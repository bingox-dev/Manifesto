// Observe EME sessions and recognize PlayReady from the actual message envelope.
(() => {
  const marker = Symbol.for('manifesto.playready.content');
  if (globalThis[marker]) return;
  globalThis[marker] = true;
  const diagnostic = { hookReady: false, keySystem: '', requestState: 'waiting' };
  function publishDiagnostic() {
    document.dispatchEvent(new CustomEvent('manifesto-pr-diagnostic', { detail: { ...diagnostic } }));
  }
  function reportState(requestState) {
    diagnostic.requestState = requestState;
    publishDiagnostic();
  }
  document.addEventListener('manifesto-pr-diagnostic-query', publishDiagnostic);
  if (typeof MediaKeySystemAccess === 'undefined' || typeof MediaKeys === 'undefined' || typeof MediaKeySession === 'undefined') {
    reportState('no-eme');
    return;
  }

  const sessions = new WeakMap();
  const forwardedEvents = new WeakSet();
  let enabled = null;
  document.addEventListener('manifesto-pr-enabled', event => { enabled = event.detail === true; });
  document.dispatchEvent(new Event('manifesto-pr-ready'));

  function status(type, success) {
    document.dispatchEvent(new CustomEvent('manifesto-pr-status', { detail: { type, success } }));
  }

  function bytesOf(buffer) {
    return buffer instanceof ArrayBuffer ? new Uint8Array(buffer) : new Uint8Array(buffer.buffer, buffer.byteOffset, buffer.byteLength);
  }

  function toBase64(buffer) {
    const bytes = bytesOf(buffer);
    let binary = '';
    for (let offset = 0; offset < bytes.length; offset += 0x8000) {
      binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000));
    }
    return btoa(binary);
  }

  function fromBase64(value) {
    return Uint8Array.from(atob(value), char => char.charCodeAt(0)).buffer;
  }

  function hasPlayReadyEnvelope(buffer) {
    const bytes = bytesOf(buffer);
    return ['utf-16le', 'utf-8'].some(encoding => /<(?:[\w.-]+:)?Challenge(?:\s|>)/i.test(new TextDecoder(encoding).decode(bytes)));
  }

  function send(type, sessionId, data) {
    return new Promise(resolve => {
      const id = `${Date.now()}-${Math.random()}`;
      const finish = result => {
        clearTimeout(timer);
        document.removeEventListener('manifesto-pr-response', receive);
        resolve(result || {});
      };
      const receive = event => {
        if (event.detail?.id === id) finish(event.detail.result);
      };
      const timer = setTimeout(() => finish({ error: 'PlayReady request timed out' }), 12000);
      document.addEventListener('manifesto-pr-response', receive);
      document.dispatchEvent(new CustomEvent('manifesto-pr-request', { detail: { id, type, payload: { sessionId, data } } }));
    });
  }

  const nativeAddListener = MediaKeySession.prototype.addEventListener;
  function observeSession(session) {
    let state = sessions.get(session);
    if (state) return state;
    state = { id: globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random()}`, intercepted: false };
    sessions.set(session, state);
    nativeAddListener.call(session, 'message', async event => {
      if (!enabled || forwardedEvents.has(event) || !(event instanceof MediaKeyMessageEvent)) return;
      if (!hasPlayReadyEnvelope(event.message)) {
        reportState('non-playready-message');
        status('EME_LICENSE_REQUEST', false);
        return;
      }
      event.stopImmediatePropagation();
      reportState('challenge-recognized');
      let message = event.message;
      state.intercepted = false;
      try {
        const response = await send('MANIFESTO_PR_REQUEST', state.id, toBase64(event.message));
        if (response.intercepted && typeof response.data === 'string') {
          message = fromBase64(response.data);
          state.intercepted = true;
        }
        status('EME_LICENSE_REQUEST', state.intercepted);
        reportState(state.intercepted ? 'challenge-processed' : response.reason === 'PRD_INVALID' ? 'prd-invalid' : 'challenge-failed');
      } catch {
        status('EME_LICENSE_REQUEST', false);
        reportState('challenge-failed');
      }
      const forwarded = new MediaKeyMessageEvent('message', { message, messageType: event.messageType });
      forwardedEvents.add(forwarded);
      session.dispatchEvent(forwarded);
    }, true);
    return state;
  }

  MediaKeySession.prototype.addEventListener = function (type, ...args) {
    if (enabled !== false && type === 'message') observeSession(this);
    return nativeAddListener.call(this, type, ...args);
  };

  const nativeRequestAccess = globalThis.navigator?.requestMediaKeySystemAccess;
  if (typeof nativeRequestAccess === 'function') {
    navigator.requestMediaKeySystemAccess = function (keySystem, ...args) {
      if (enabled === false) return nativeRequestAccess.apply(this, [keySystem, ...args]);
      diagnostic.keySystem = typeof keySystem === 'string' ? keySystem : '';
      reportState('requested');
      return nativeRequestAccess.apply(this, [keySystem, ...args]).then(access => {
        diagnostic.keySystem = access.keySystem || diagnostic.keySystem;
        reportState('accepted');
        return access;
      }, error => {
        reportState(error?.name === 'NotSupportedError' ? 'unsupported' : 'rejected');
        throw error;
      });
    };
  }

  const nativeCreateMediaKeys = MediaKeySystemAccess.prototype.createMediaKeys;
  MediaKeySystemAccess.prototype.createMediaKeys = function (...args) {
    const result = nativeCreateMediaKeys.apply(this, args);
    if (enabled === false) return result;
    return result.then(keys => {
      if (enabled) {
        diagnostic.keySystem = this.keySystem || diagnostic.keySystem;
        reportState('accepted');
        status('EME_CREATE_MEDIA_KEYS', true);
      }
      return keys;
    }, error => {
      if (enabled) status('EME_CREATE_MEDIA_KEYS', false);
      throw error;
    });
  };

  const nativeCreateSession = MediaKeys.prototype.createSession;
  MediaKeys.prototype.createSession = function (...args) {
    const session = nativeCreateSession.apply(this, args);
    if (enabled !== false) observeSession(session);
    if (enabled) status('EME_CREATE_SESSION', true);
    return session;
  };

  const nativeGenerateRequest = MediaKeySession.prototype.generateRequest;
  MediaKeySession.prototype.generateRequest = function (...args) {
    if (enabled !== false) observeSession(this);
    const result = nativeGenerateRequest.apply(this, args);
    if (!enabled) return result;
    return result.then(value => { status('EME_GENERATE_REQUEST', true); return value; }, error => {
      status('EME_GENERATE_REQUEST', false);
      throw error;
    });
  };

  const nativeUpdate = MediaKeySession.prototype.update;
  MediaKeySession.prototype.update = function (...args) {
    const state = sessions.get(this);
    if (!enabled || !state?.intercepted) return nativeUpdate.apply(this, args);
    state.intercepted = false;
    return send('MANIFESTO_PR_RESPONSE', state.id, toBase64(args[0]))
      .then(result => {
        status('EME_LICENSE', result.success === true);
        reportState(result.success ? 'license-processed' : result.reason === 'PRD_INVALID' ? 'prd-invalid' : 'license-failed');
      })
      .catch(() => {
  const marker = Symbol.for('manifesto.playready.content');
  if (globalThis[marker]) return;
  globalThis[marker] = true;
        status('EME_LICENSE', false);
        reportState('license-failed');
      })
      .then(() => nativeUpdate.apply(this, args));
  };

  diagnostic.hookReady = true;
  publishDiagnostic();
})();
