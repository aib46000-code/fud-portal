'use strict';

/**
 * Isolated HTTP timeout verification suite for backend/services/emailProviders.js
 *
 * Uses mocked globalThis.fetch and mock transporters only:
 * - Zero real emails sent
 * - Zero production or Railway network access
 * - Restores globals, loggers, and timers cleanly after each test
 */

const assert = require('assert');
const logger = require('./backend/utils/logger');
const providersModule = require('./backend/services/emailProviders');

const {
  getProvider,
  BrevoApiProvider,
  BrevoProvider,
  SmtpProvider,
  ResendProvider,
  MailgunProvider,
  fetchWithTimeout,
} = providersModule;

let passed = 0;
let failed = 0;
const unhandledRejections = [];

function onUnhandledRejection(reason) {
  unhandledRejections.push(reason);
}
process.on('unhandledRejection', onUnhandledRejection);

async function runTest(name, fn) {
  try {
    await fn();
    passed++;
    console.log(`  PASS  ${name}`);
  } catch (err) {
    failed++;
    console.error(`  FAIL  ${name}`);
    console.error(`        ${err && err.stack ? err.stack : err}`);
  }
}

async function flushMicrotasksAndShortTick(ms = 15) {
  await new Promise((r) => setTimeout(r, ms));
}

async function withMockedFetch(mockFn, fn) {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = mockFn;
  try {
    return await fn();
  } finally {
    globalThis.fetch = originalFetch;
  }
}

async function withTimerSpy({ accelerateThresholdMs = null, acceleratedDelayMs = 5 } = {}, fn) {
  const origSetTimeout = globalThis.setTimeout;
  const origClearTimeout = globalThis.clearTimeout;
  let nextId = 1;
  const activeRealTimers = new Map();
  let scheduledCount = 0;
  let clearedCount = 0;
  const scheduledDelays = [];

  globalThis.setTimeout = (cb, delay, ...args) => {
    const effectiveDelay =
      accelerateThresholdMs !== null && typeof delay === 'number' && delay >= accelerateThresholdMs
        ? acceleratedDelayMs
        : delay;

    scheduledCount++;
    scheduledDelays.push(delay);
    const trackedId = nextId++;
    const realTimer = origSetTimeout(() => {
      activeRealTimers.delete(trackedId);
      cb(...args);
    }, effectiveDelay);
    activeRealTimers.set(trackedId, realTimer);
    // Avoid keeping process alive if anything goes wrong
    return trackedId;
  };

  globalThis.clearTimeout = (id) => {
    if (activeRealTimers.has(id)) {
      clearedCount++;
      const realTimer = activeRealTimers.get(id);
      activeRealTimers.delete(id);
      origClearTimeout(realTimer);
    } else if (typeof id === 'number' && id < nextId) {
      clearedCount++;
    } else {
      origClearTimeout(id);
    }
  };

  try {
    const result = await fn({
      getActiveCount: () => activeRealTimers.size,
      getScheduledCount: () => scheduledCount,
      getClearedCount: () => clearedCount,
      getScheduledDelays: () => scheduledDelays.slice(),
    });
    return result;
  } finally {
    for (const realTimer of activeRealTimers.values()) {
      origClearTimeout(realTimer);
    }
    activeRealTimers.clear();
    globalThis.setTimeout = origSetTimeout;
    globalThis.clearTimeout = origClearTimeout;
  }
}

async function withCapturedLogs(fn) {
  const origInfo = logger.info;
  const origWarn = logger.warn;
  const origError = logger.error;
  const entries = [];

  logger.info = (...args) => entries.push(args.map(String).join(' '));
  logger.warn = (...args) => entries.push(args.map(String).join(' '));
  logger.error = (...args) => entries.push(args.map(String).join(' '));

  try {
    return await fn(entries);
  } finally {
    logger.info = origInfo;
    logger.warn = origWarn;
    logger.error = origError;
  }
}

function makeAbortError() {
  const err = new Error('The operation was aborted');
  err.name = 'AbortError';
  return err;
}

async function main() {
  console.log('\n=== FUD Portal v1.1.8 — HTTP Response-Body Timeout Tests ===\n');

  await runTest('1. Minimum exports contract preserved (withTimeoutSimple not exposed)', async () => {
    assert.strictEqual(typeof fetchWithTimeout, 'function');
    assert.strictEqual(typeof getProvider, 'function');
    assert.strictEqual(typeof BrevoApiProvider, 'function');
    assert.strictEqual(typeof BrevoProvider, 'function');
    assert.strictEqual(typeof SmtpProvider, 'function');
    assert.strictEqual(typeof ResendProvider, 'function');
    assert.strictEqual(typeof MailgunProvider, 'function');
    assert.strictEqual(providersModule.withTimeoutSimple, undefined);
    assert.strictEqual(providersModule.withTimeout, undefined);
  });

  await runTest('2. JSON body consumption succeeds and preserves response properties without mutating options', async () => {
    const callerOpts = {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{"ok":true}',
    };
    let capturedOpts = null;

    await withMockedFetch(async (url, opts) => {
      capturedOpts = opts;
      assert.strictEqual(url, 'https://mock.test/json');
      return {
        ok: true,
        status: 201,
        statusText: 'Created',
        headers: { 'content-type': 'application/json' },
        text: async () => '{"messageId":"msg-123","nested":{"a":1}}',
      };
    }, async () => {
      const res = await fetchWithTimeout('https://mock.test/json', callerOpts, 250, 'Request timed out');
      assert.strictEqual(res.ok, true);
      assert.strictEqual(res.status, 201);
      assert.strictEqual(res.statusText, 'Created');
      assert.deepStrictEqual(res.headers, { 'content-type': 'application/json' });
      assert.strictEqual(await res.text(), '{"messageId":"msg-123","nested":{"a":1}}');
      assert.deepStrictEqual(await res.json(), { messageId: 'msg-123', nested: { a: 1 } });
      assert.strictEqual(callerOpts.signal, undefined, 'caller options must not be mutated');
      assert.ok(capturedOpts.signal instanceof AbortSignal);
      assert.strictEqual(capturedOpts.signal.aborted, false);
    });
  });

  await runTest('3. Plain-text body & json()-only mock fallback preserve downstream semantics', async () => {
    await withMockedFetch(async () => ({
      ok: true,
      status: 202,
      statusText: 'Accepted',
      text: async () => 'accepted-plain-text',
    }), async () => {
      const res = await fetchWithTimeout('https://mock.test/text', { method: 'GET' }, 200, 'Timed out');
      assert.strictEqual(await res.text(), 'accepted-plain-text');
      const fallback = await res.json().catch(() => ({}));
      assert.deepStrictEqual(fallback, {});
    });

    await withMockedFetch(async () => ({
      ok: true,
      status: 200,
      statusText: 'OK',
      json: async () => ({ id: 'json-only-mock' }),
    }), async () => {
      const res = await fetchWithTimeout('https://mock.test/json-only', { method: 'GET' }, 200, 'Timed out');
      assert.deepStrictEqual(await res.json(), { id: 'json-only-mock' });
      assert.strictEqual(await res.text(), '{"id":"json-only-mock"}');
    });
  });

  await runTest('4. Timeout waiting for response headers aborts signal and rejects with custom error', async () => {
    let seenSignal = null;
    let abortCount = 0;

    await withMockedFetch((url, opts) => {
      seenSignal = opts.signal;
      return new Promise((_, reject) => {
        opts.signal.addEventListener('abort', () => {
          abortCount++;
          // Reject synchronously inside abort listener to test race priority
          reject(makeAbortError());
        });
      });
    }, async () => {
      await assert.rejects(
        () => fetchWithTimeout('https://mock.test/hang-headers', { method: 'GET' }, 30, 'Headers timeout 30ms'),
        (err) => err && err.message === 'Headers timeout 30ms'
      );
    });

    assert.strictEqual(abortCount, 1);
    assert.strictEqual(seenSignal.aborted, true);
    await flushMicrotasksAndShortTick(20);
    assert.strictEqual(unhandledRejections.length, 0);
  });

  await runTest('5. Timeout waiting for hung headers when fetch ignores AbortSignal still rejects cleanly', async () => {
    let seenSignal = null;

    await withMockedFetch((url, opts) => {
      seenSignal = opts.signal;
      return new Promise(() => {});
    }, async () => {
      await assert.rejects(
        () => fetchWithTimeout('https://mock.test/ignore-abort-headers', {}, 25, 'No-signal header timeout'),
        (err) => err && err.message === 'No-signal header timeout'
      );
    });

    assert.ok(seenSignal && seenSignal.aborted === true);
    await flushMicrotasksAndShortTick(15);
    assert.strictEqual(unhandledRejections.length, 0);
  });

  await runTest('6. Timeout consuming slow response body after headers arrive aborts and throws custom error', async () => {
    let seenSignal = null;
    let bodyAbortCount = 0;

    await withMockedFetch(async (url, opts) => {
      seenSignal = opts.signal;
      return {
        ok: true,
        status: 200,
        statusText: 'OK',
        text: () =>
          new Promise((_, reject) => {
            opts.signal.addEventListener('abort', () => {
              bodyAbortCount++;
              // Delay rejection asynchronously to verify .catch prevents unhandledRejection
              setTimeout(() => reject(makeAbortError()), 5);
            });
          }),
      };
    }, async () => {
      await assert.rejects(
        () => fetchWithTimeout('https://mock.test/hang-body', { method: 'POST' }, 35, 'Body timeout 35ms'),
        (err) => err && err.message === 'Body timeout 35ms'
      );
    });

    assert.strictEqual(bodyAbortCount, 1);
    assert.strictEqual(seenSignal.aborted, true);
    await flushMicrotasksAndShortTick(25);
    assert.strictEqual(unhandledRejections.length, 0);
  });

  await runTest('7. Synchronous abort inside res.text() still yields custom timeout errorMessage', async () => {
    let seenSignal = null;

    await withMockedFetch(async (url, opts) => {
      seenSignal = opts.signal;
      return {
        ok: true,
        status: 200,
        statusText: 'OK',
        text: () =>
          new Promise((_, reject) => {
            opts.signal.addEventListener('abort', () => reject(makeAbortError()));
          }),
      };
    }, async () => {
      await assert.rejects(
        () => fetchWithTimeout('https://mock.test/sync-body-abort', {}, 30, 'Sync body abort timeout'),
        (err) => err && err.message === 'Sync body abort timeout'
      );
    });

    assert.strictEqual(seenSignal.aborted, true);
    await flushMicrotasksAndShortTick(20);
    assert.strictEqual(unhandledRejections.length, 0);
  });

  await runTest('8. One combined deadline spans BOTH headers and response body (no reset after headers)', async () => {
    // Combined duration: 55ms headers + 65ms body = 120ms, deadline = 90ms -> must time out
    let seenSignal = null;
    await withMockedFetch(async (url, opts) => {
      seenSignal = opts.signal;
      await new Promise((r) => setTimeout(r, 55));
      return {
        ok: true,
        status: 200,
        statusText: 'OK',
        text: () =>
          new Promise((resolve, reject) => {
            const t = setTimeout(() => resolve('{"done":true}'), 65);
            opts.signal.addEventListener('abort', () => {
              clearTimeout(t);
              reject(makeAbortError());
            });
          }),
      };
    }, async () => {
      const start = Date.now();
      await assert.rejects(
        () => fetchWithTimeout('https://mock.test/combined-timeout', {}, 90, 'Combined deadline exceeded'),
        (err) => err && err.message === 'Combined deadline exceeded'
      );
      const elapsed = Date.now() - start;
      assert.strictEqual(seenSignal.aborted, true);
      assert.ok(elapsed >= 75 && elapsed < 140, `Expected combined timeout around 90ms, got ${elapsed}ms`);
    });

    // Control within budget: 35ms headers + 35ms body = 70ms, deadline = 160ms -> must succeed
    await withMockedFetch(async () => {
      await new Promise((r) => setTimeout(r, 35));
      return {
        ok: true,
        status: 200,
        statusText: 'OK',
        text: async () => {
          await new Promise((r) => setTimeout(r, 35));
          return '{"done":true}';
        },
      };
    }, async () => {
      const res = await fetchWithTimeout('https://mock.test/combined-ok', {}, 160, 'Should not timeout');
      assert.deepStrictEqual(await res.json(), { done: true });
    });
  });

  await runTest('9. External options.signal: pre-aborted prevents request & live abort propagates cleanly', async () => {
    // Subcase A: already-aborted external signal prevents fetch from starting and schedules no timer
    await withTimerSpy({}, async (spy) => {
      let fetchCalls = 0;
      const preAborted = new AbortController();
      preAborted.abort();

      await withMockedFetch(async () => {
        fetchCalls++;
        return { ok: true, status: 200, statusText: 'OK', text: async () => '{}' };
      }, async () => {
        await assert.rejects(
          () => fetchWithTimeout('https://mock.test/pre-aborted', { signal: preAborted.signal }, 500, 'Timeout'),
          (err) => err && err.name === 'AbortError'
        );
      });
      assert.strictEqual(fetchCalls, 0, 'Pre-aborted signal must prevent fetch from starting');
      assert.strictEqual(spy.getScheduledCount(), 0, 'Pre-aborted signal must not schedule a timer');

      const customAborted = new AbortController();
      customAborted.abort(new Error('Already cancelled'));
      await withMockedFetch(async () => {
        fetchCalls++;
        return { ok: true, status: 200, statusText: 'OK', text: async () => '{}' };
      }, async () => {
        await assert.rejects(
          () => fetchWithTimeout('https://mock.test/pre-aborted-custom', { signal: customAborted.signal }, 500, 'Timeout'),
          (err) => err && err.message === 'Already cancelled'
        );
      });
      assert.strictEqual(fetchCalls, 0);
    });

    // Subcase B: live abort during response body read propagates cleanly
    const extController = new AbortController();
    let seenSignal = null;

    await withMockedFetch(async (url, opts) => {
      seenSignal = opts.signal;
      return {
        ok: true,
        status: 200,
        statusText: 'OK',
        text: () =>
          new Promise((_, reject) => {
            opts.signal.addEventListener('abort', () => reject(makeAbortError()));
          }),
      };
    }, async () => {
      setTimeout(() => extController.abort(new Error('Caller cancelled')), 20);
      await assert.rejects(
        () => fetchWithTimeout('https://mock.test/ext-abort', { signal: extController.signal }, 500, 'Timeout'),
        (err) => err && err.name === 'AbortError'
      );
      assert.strictEqual(seenSignal.aborted, true);
    });
  });

  await runTest('10. Zero timer leaks across success, network error, sync throw, header timeout, and body timeout', async () => {
    await withTimerSpy({}, async (spy) => {
      // (a) Fast success
      await withMockedFetch(
        async () => ({ ok: true, status: 200, statusText: 'OK', text: async () => '{"ok":true}' }),
        () => fetchWithTimeout('https://mock.test/t1', {}, 5000, 't1')
      );
      assert.strictEqual(spy.getActiveCount(), 0, 'Active timers after success');

      // (b) Immediate async rejection
      await assert.rejects(() =>
        withMockedFetch(
          async () => {
            throw new Error('ECONNRESET');
          },
          () => fetchWithTimeout('https://mock.test/t2', {}, 5000, 't2')
        )
      );
      assert.strictEqual(spy.getActiveCount(), 0, 'Active timers after async rejection');

      // (c) Synchronous throw inside fetchApi
      await assert.rejects(() =>
        withMockedFetch(
          () => {
            throw new Error('SYNC_FAIL');
          },
          () => fetchWithTimeout('https://mock.test/t3', {}, 5000, 't3')
        )
      );
      assert.strictEqual(spy.getActiveCount(), 0, 'Active timers after sync throw');

      // (d) Header timeout
      await assert.rejects(() =>
        withMockedFetch(
          () => new Promise(() => {}),
          () => fetchWithTimeout('https://mock.test/t4', {}, 25, 't4-timeout')
        )
      );
      assert.strictEqual(spy.getActiveCount(), 0, 'Active timers after header timeout');

      // (e) Body timeout
      await assert.rejects(() =>
        withMockedFetch(
          async () => ({ ok: true, status: 200, statusText: 'OK', text: () => new Promise(() => {}) }),
          () => fetchWithTimeout('https://mock.test/t5', {}, 25, 't5-timeout')
        )
      );
      assert.strictEqual(spy.getActiveCount(), 0, 'Active timers after body timeout');
      assert.strictEqual(spy.getScheduledCount(), 5);
    });
  });

  await runTest('11. BrevoApiProvider.send: success, error handling, slow-body timeout without POST retry, no secret logs', async () => {
    const provider = new BrevoApiProvider();
    provider.apiKey = 'dummy-brevo-secret-999';

    // Success case
    await withCapturedLogs(async (logs) => {
      await withMockedFetch(async (url, opts) => {
        assert.strictEqual(url, 'https://api.brevo.com/v3/smtp/email');
        assert.strictEqual(opts.method, 'POST');
        assert.strictEqual(opts.headers['api-key'], 'dummy-brevo-secret-999');
        const body = JSON.parse(opts.body);
        assert.strictEqual(body.to[0].email, 'student@example.edu');
        return {
          ok: true,
          status: 201,
          statusText: 'Created',
          text: async () => '{"messageId":"<brevo-ok-1@example.edu>"}',
        };
      }, async () => {
        const res = await provider.send({
          from: 'noreply@example.edu',
          fromName: 'FUD Portal',
          to: 'student@example.edu',
          subject: 'Test',
          html: '<p>Hi</p>',
        });
        assert.deepStrictEqual(res, { messageId: '<brevo-ok-1@example.edu>', previewUrl: null });
      });

      assert.ok(logs.every((line) => !line.includes('dummy-brevo-secret-999')));
    });

    // !res.ok error handling
    await withMockedFetch(async () => ({
      ok: false,
      status: 400,
      statusText: 'Bad Request',
      text: async () => '{"message":"Invalid recipient"}',
    }), async () => {
      await assert.rejects(
        () =>
          provider.send({
            from: 'noreply@example.edu',
            fromName: 'FUD Portal',
            to: 'bad@example.edu',
            subject: 'Test',
            html: '<p>Hi</p>',
          }),
        (err) => err && err.message === 'Brevo Error: Invalid recipient'
      );
    });

    // Slow response body timeout (30000ms accelerated in test): must abort, fail once, never retry POST
    await withTimerSpy({ accelerateThresholdMs: 10000, acceleratedDelayMs: 10 }, async (spy) => {
      let fetchCalls = 0;
      let capturedSignal = null;

      await withMockedFetch(async (url, opts) => {
        fetchCalls++;
        capturedSignal = opts.signal;
        return {
          ok: true,
          status: 201,
          statusText: 'Created',
          text: () =>
            new Promise((_, reject) => {
              opts.signal.addEventListener('abort', () => reject(makeAbortError()));
            }),
        };
      }, async () => {
        await assert.rejects(
          () =>
            provider.send({
              from: 'noreply@example.edu',
              fromName: 'FUD Portal',
              to: 'student@example.edu',
              subject: 'Test',
              html: '<p>Hi</p>',
            }),
          (err) => err && err.message === 'Brevo API request timed out after 30s'
        );
      });

      assert.strictEqual(fetchCalls, 1, 'Brevo POST must NOT be retried automatically on timeout');
      assert.strictEqual(capturedSignal.aborted, true);
      assert.ok(spy.getScheduledDelays().includes(30000));
      assert.strictEqual(spy.getActiveCount(), 0);
    });
  });

  await runTest('12. BrevoApiProvider.verify preserves original key-presence verification without network calls', async () => {
    const provider = new BrevoApiProvider();
    let fetchCalls = 0;

    await withCapturedLogs(async (logs) => {
      await withMockedFetch(async () => {
        fetchCalls++;
        return { ok: true, status: 200, statusText: 'OK', text: async () => '{}' };
      }, async () => {
        provider.apiKey = '';
        const missingRes = await provider.verify();
        assert.deepStrictEqual(missingRes, { ok: false, error: 'BREVO_API_KEY is not set' });

        provider.apiKey = 'dummy-brevo-verify-key';
        const okRes = await provider.verify();
        assert.deepStrictEqual(okRes, { ok: true, user: 'Brevo API', host: 'api.brevo.com' });
      });

      assert.strictEqual(fetchCalls, 0);
      assert.ok(logs.every((line) => !line.includes('dummy-brevo-verify-key')));
    });
  });

  await runTest('13. ResendProvider.send: success, !res.ok error, and slow-body timeout without POST retry', async () => {
    const provider = new ResendProvider();
    provider.apiKey = 'dummy-resend-secret-777';

    // Success
    await withMockedFetch(async (url, opts) => {
      assert.strictEqual(url, 'https://api.resend.com/emails');
      assert.strictEqual(opts.method, 'POST');
      assert.strictEqual(opts.headers.Authorization, 'Bearer dummy-resend-secret-777');
      return {
        ok: true,
        status: 200,
        statusText: 'OK',
        text: async () => '{"id":"resend-msg-1"}',
      };
    }, async () => {
      const res = await provider.send({
        from: 'noreply@example.edu',
        fromName: 'FUD Portal',
        to: 'student@example.edu',
        subject: 'Hello',
        html: '<p>World</p>',
      });
      assert.deepStrictEqual(res, { messageId: 'resend-msg-1', previewUrl: null });
    });

    // !res.ok
    await withMockedFetch(async () => ({
      ok: false,
      status: 422,
      statusText: 'Unprocessable Entity',
      text: async () => '{"message":"Invalid domain"}',
    }), async () => {
      await assert.rejects(
        () =>
          provider.send({
            from: 'noreply@example.edu',
            fromName: 'FUD Portal',
            to: 'student@example.edu',
            subject: 'Hello',
            html: '<p>World</p>',
          }),
        (err) => err && err.message === 'Resend Error: Invalid domain'
      );
    });

    // Slow body timeout without POST retry
    await withTimerSpy({ accelerateThresholdMs: 10000, acceleratedDelayMs: 10 }, async (spy) => {
      let calls = 0;
      await withMockedFetch(async () => {
        calls++;
        return {
          ok: true,
          status: 200,
          statusText: 'OK',
          text: () => new Promise(() => {}),
        };
      }, async () => {
        await assert.rejects(
          () =>
            provider.send({
              from: 'noreply@example.edu',
              fromName: 'FUD Portal',
              to: 'student@example.edu',
              subject: 'Hello',
              html: '<p>World</p>',
            }),
          (err) => err && err.message === 'Resend API request timed out after 30s'
        );
      });
      assert.strictEqual(calls, 1, 'Resend POST must NOT be retried on timeout');
      assert.strictEqual(spy.getActiveCount(), 0);
    });
  });

  await runTest('14. MailgunProvider.send: success, !res.ok error, and slow-body timeout without POST retry', async () => {
    const provider = new MailgunProvider();
    provider.apiKey = 'dummy-mg-key-555';
    provider.domain = 'mg.example.edu';

    // Success
    await withMockedFetch(async (url, opts) => {
      assert.strictEqual(url, 'https://api.mailgun.net/v3/mg.example.edu/messages');
      assert.strictEqual(opts.method, 'POST');
      assert.strictEqual(
        opts.headers.Authorization,
        `Basic ${Buffer.from('api:dummy-mg-key-555').toString('base64')}`
      );
      return {
        ok: true,
        status: 200,
        statusText: 'OK',
        text: async () => '{"id":"<mg-1@mg.example.edu>"}',
      };
    }, async () => {
      const res = await provider.send({
        from: 'noreply@example.edu',
        fromName: 'FUD Portal',
        to: 'student@example.edu',
        subject: 'Hello',
        html: '<p>Mailgun</p>',
      });
      assert.deepStrictEqual(res, { messageId: '<mg-1@mg.example.edu>', previewUrl: null });
    });

    // !res.ok
    await withMockedFetch(async () => ({
      ok: false,
      status: 400,
      statusText: 'Bad Request',
      text: async () => '{"message":"Bad recipient"}',
    }), async () => {
      await assert.rejects(
        () =>
          provider.send({
            from: 'noreply@example.edu',
            fromName: 'FUD Portal',
            to: 'student@example.edu',
            subject: 'Hello',
            html: '<p>Mailgun</p>',
          }),
        (err) => err && err.message === 'Mailgun Error: Bad recipient'
      );
    });

    // Slow body timeout without POST retry
    await withTimerSpy({ accelerateThresholdMs: 10000, acceleratedDelayMs: 10 }, async (spy) => {
      let calls = 0;
      await withMockedFetch(async () => {
        calls++;
        return {
          ok: true,
          status: 200,
          statusText: 'OK',
          text: () => new Promise(() => {}),
        };
      }, async () => {
        await assert.rejects(
          () =>
            provider.send({
              from: 'noreply@example.edu',
              fromName: 'FUD Portal',
              to: 'student@example.edu',
              subject: 'Hello',
              html: '<p>Mailgun</p>',
            }),
          (err) => err && err.message === 'Mailgun API request timed out after 30s'
        );
      });
      assert.strictEqual(calls, 1, 'Mailgun POST must NOT be retried on timeout');
      assert.strictEqual(spy.getActiveCount(), 0);
    });
  });

  await runTest('15. SmtpProvider.verify preserves withTimeoutSimple behavior (success and timeout)', async () => {
    await withCapturedLogs(async () => {
      const okSmtp = new SmtpProvider({ host: 'smtp.example.edu', port: 587, user: 'noreply@example.edu' });
      okSmtp.transporter = { verify: async () => true };
      const okRes = await okSmtp.verify();
      assert.deepStrictEqual(okRes, { ok: true, user: 'noreply@example.edu', host: 'smtp.example.edu' });

      await withTimerSpy({ accelerateThresholdMs: 1000, acceleratedDelayMs: 5 }, async (spy) => {
        const hangSmtp = new SmtpProvider({ host: 'smtp.hang.edu', port: 587, user: 'noreply@example.edu' });
        hangSmtp.transporter = { verify: () => new Promise(() => {}) };
        const res = await hangSmtp.verify();
        assert.strictEqual(res.ok, false);
        assert.ok(/SMTP verify timeout after 15000ms/.test(res.error), `Unexpected error: ${res.error}`);
        assert.strictEqual(spy.getActiveCount(), 0);
      });
    });
  });

  await flushMicrotasksAndShortTick(25);
  assert.strictEqual(
    unhandledRejections.length,
    0,
    `Expected 0 unhandled rejections across entire suite, observed ${unhandledRejections.length}`
  );

  process.off('unhandledRejection', onUnhandledRejection);
  console.log(`\nSummary: ${passed} passed, ${failed} failed (unhandledRejections: ${unhandledRejections.length})`);
  if (failed > 0) {
    process.exit(1);
  }
}

main().catch((err) => {
  console.error('Fatal test runner error:', err);
  process.exit(1);
});
