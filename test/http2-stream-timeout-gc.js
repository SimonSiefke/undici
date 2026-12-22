'use strict'

const { test, after } = require('node:test')
const assert = require('node:assert')
const { once } = require('node:events')
const { createServer } = require('node:http2')
const diagnosticsChannel = require('node:diagnostics_channel')
const { setTimeout: sleep } = require('node:timers/promises')
const { H2CClient } = require('..')

test('closing an h2c client does not keep its last stream alive until the body timeout fires', { skip: typeof global.gc !== 'function' }, async () => {
  const server = createServer()
  server.on('stream', (stream) => {
    stream.respond({ ':status': 200 })
    stream.end('ok')
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  after(() => server.close())

  const streams = []
  const onStreamCreated = ({ stream }) => streams.push(new WeakRef(stream))
  diagnosticsChannel.subscribe('http2.client.stream.created', onStreamCreated)
  after(() => diagnosticsChannel.unsubscribe('http2.client.stream.created', onStreamCreated))

  // Keep the client and response body out of this scope, so only undici and
  // Node can still reference the stream.
  async function requestAndClose () {
    const client = new H2CClient(`http://127.0.0.1:${server.address().port}`)
    const { statusCode, body } = await client.request({ path: '/', method: 'GET' })
    assert.strictEqual(statusCode, 200)
    assert.strictEqual(await body.text(), 'ok')
    await client.close()
  }
  await requestAndClose()

  assert.strictEqual(streams.length, 1)
  for (let i = 0; i < 50 && streams[0].deref() !== undefined; i++) {
    await sleep(10)
    global.gc()
  }
  assert.strictEqual(streams[0].deref(), undefined)
})
