const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const { execFileSync, spawn } = require('node:child_process');

const sourceDirectory = path.resolve(__dirname, '..');
const root = path.resolve(sourceDirectory, '..');
const payload = fs.readFileSync(path.join(root, 'pldmgr.elf'));
const compiler = process.env.HOST_CC || 'cc';
let temporaryDirectory;
let sender;
let port;

function listen(server, selectedPort = 0) {
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(selectedPort, '127.0.0.1', () => {
      server.removeListener('error', reject);
      resolve(server.address().port);
    });
  });
}

function close(server) {
  return new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
}

function compile(output, extra = [], source = 'main.c') {
  execFileSync(compiler, ['-std=c11', '-O2', '-Wall', '-Wextra', '-Werror',
    `-DSENDER_PORT=${port}`, ...extra, source, 'payload.S', '-o', output],
  { cwd: sourceDirectory, stdio: 'pipe' });
}

function run(executable = sender) {
  return new Promise((resolve, reject) => {
    const child = spawn(executable, [], { stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '', stderr = '';
    const timer = setTimeout(() => {
      child.kill('SIGTERM');
      reject(new Error('Native sender timed out'));
    }, 20000);
    child.stdout.on('data', data => { stdout += data; });
    child.stderr.on('data', data => { stderr += data; });
    child.once('error', error => { clearTimeout(timer); reject(error); });
    child.once('close', (code, signal) => { clearTimeout(timer); resolve({ code, signal, stdout, stderr }); });
  });
}

function receiver() {
  const parts = [];
  const sockets = new Set();
  let received;
  const complete = new Promise(resolve => { received = resolve; });
  const server = net.createServer(socket => {
    sockets.add(socket);
    socket.on('data', bytes => parts.push(bytes));
    socket.on('end', () => received(Buffer.concat(parts)));
    socket.on('error', () => {});
    socket.on('close', () => sockets.delete(socket));
  });
  return { server, complete, async cleanup() {
    for (const socket of sockets) socket.destroy();
    await close(server);
  } };
}

before(async () => {
  temporaryDirectory = fs.mkdtempSync(path.join(os.tmpdir(), 'pldmgr-sender-test-'));
  const reservation = net.createServer();
  port = await listen(reservation);
  await close(reservation);
  sender = path.join(temporaryDirectory, 'sender');
  compile(sender);
});

after(() => fs.rmSync(temporaryDirectory, { recursive: true, force: true }));

test('sends the exact embedded ELF through a real TCP connection', { timeout: 20000 }, async () => {
  const target = receiver();
  await listen(target.server, port);
  try {
    const [result, bytes] = await Promise.all([run(), target.complete]);
    assert.equal(result.code, 0, result.stderr);
    assert.equal(result.signal, null);
    assert.ok(bytes.equals(payload), 'TCP data must exactly match pldmgr.elf');
    assert.match(result.stdout, /pldmgr\.elf sent/);
  } finally {
    await target.cleanup();
  }
});

test('waits for a loader that starts after the sender', { timeout: 20000 }, async () => {
  const target = receiver();
  const pending = run();
  await new Promise(resolve => setTimeout(resolve, 400));
  await listen(target.server, port);
  try {
    const [result, bytes] = await Promise.all([pending, target.complete]);
    assert.equal(result.code, 0, result.stderr);
    assert.ok(bytes.equals(payload));
  } finally {
    await target.cleanup();
  }
});

test('reports a missing loader after exhausting retries', { timeout: 20000 }, async () => {
  const result = await run();
  assert.equal(result.code, 1);
  assert.match(result.stderr, /Cannot connect to elfldr/);
  assert.doesNotMatch(result.stdout, /pldmgr\.elf sent/);
});

test('rejects a malformed embedded file before opening a connection', async () => {
  const invalid = path.join(temporaryDirectory, 'invalid.elf');
  const executable = path.join(temporaryDirectory, 'invalid-sender');
  fs.writeFileSync(invalid, Buffer.alloc(4096));
  compile(executable, [`-DPAYLOAD_FILE=${JSON.stringify(invalid)}`]);
  const result = await run(executable);
  assert.equal(result.code, 1);
  assert.match(result.stderr, /not an ELF/);
  assert.doesNotMatch(result.stderr, /Cannot connect/);
});

test('handles interrupted and partial writes, zero writes, and socket errors', () => {
  const fixture = path.join(temporaryDirectory, 'write-test.c');
  const executable = path.join(temporaryDirectory, 'write-test');
  fs.writeFileSync(fixture, `
#include <assert.h>
#define main sender_program_main
#define write simulated_write
#include ${JSON.stringify(path.join(sourceDirectory, 'main.c'))}
#undef main
#undef write
static unsigned char received[0x20007];
static size_t received_size;
static int calls;
static int mode;
ssize_t simulated_write(int fd, const void *data, size_t size) {
    (void)fd;
    assert(size <= 0x10000);
    if (mode == 1) return 0;
    if (mode == 2) { errno = EPIPE; return -1; }
    if (!calls++) { errno = EINTR; return -1; }
    size_t count = size > 123 ? 123 : size;
    memcpy(received + received_size, data, count);
    received_size += count;
    return (ssize_t)count;
}
int main(void) {
    unsigned char bytes[sizeof(received)];
    for (size_t i = 0; i < sizeof(bytes); i++) bytes[i] = (unsigned char)i;
    assert(send_payload(10, bytes, sizeof(bytes)) == 0);
    assert(received_size == sizeof(bytes));
    assert(memcmp(received, bytes, sizeof(bytes)) == 0);
    mode = 1;
    assert(send_payload(10, bytes, sizeof(bytes)) == -1);
    mode = 2;
    assert(send_payload(10, bytes, sizeof(bytes)) == -1);
    return 0;
}
`);
  compile(executable, [], fixture);
  execFileSync(executable, [], { stdio: 'pipe' });
});

test('the PS5 artifact embeds the current payload exactly once', () => {
  const binary = fs.readFileSync(path.join(root, 'pldmgr-sender.elf'));
  assert.ok(binary.subarray(0, 4).equals(Buffer.from([0x7f, 0x45, 0x4c, 0x46])));
  assert.equal(binary[4], 2);
  assert.equal(binary.readUInt16LE(18), 62);
  const position = binary.indexOf(payload);
  assert.ok(position >= 0, 'The native ELF must embed the exact current pldmgr.elf');
  assert.equal(binary.indexOf(payload, position + 1), -1);
});

test('the fresh page waits for load and starts only the separate sender', () => {
  const html = fs.readFileSync(path.join(root, 'send-pldmgr.html'), 'utf8');
  const code = html.match(/<script>([\s\S]*?)<\/script>/)[1];
  for (const href of ['https://eskiell.github.io/ps5-1400-1423/send-pldmgr.html', 'https://example.test/project/send-pldmgr.html?x=1']) {
    let onload, timer;
    const navigations = [];
    const link = {};
    vm.runInNewContext(code, { URL, document: {getElementById() { return link; }}, window: {
      location: { href, replace(url) { navigations.push(url); } },
      addEventListener(event, callback, options) { assert.equal(event, 'load'); assert.equal(options.once, true); onload = callback; },
      setTimeout(callback, delay) { assert.equal(delay, 1000); timer = callback; },
    } });
    assert.equal(navigations.length, 0);
    onload();
    assert.equal(navigations.length, 0);
    timer();
    assert.equal(navigations.length, 1);
    const endpoint = new URL(navigations[0]);
    assert.equal(endpoint.origin, 'http://127.0.0.1:9021');
    const artifact = new URL(endpoint.searchParams.get('uri'));
    assert.equal(artifact.origin, new URL(href).origin);
    assert.ok(artifact.pathname.endsWith('/pldmgr-sender.elf'));
    assert.ok(artifact.searchParams.has('v'));
    assert.equal(link.href, navigations[0]);
  }
});

test('JB navigation opens the separate page only after success', async () => {
  const code = fs.readFileSync(path.join(root, 'src/main.js'), 'utf8')
    .replace(/main\(\)\.catch\([^\n]+\);\s*$/, '');
  for (const href of ['https://eskiell.github.io/ps5-1400-1423/', 'https://example.test/project/index.html?full=1']) {
    for (const ok of [true, false]) {
      const navigations = [];
      const context = vm.createContext({ URL,
        window: {location: {href, search: new URL(href).search, replace(url) { navigations.push(url); }}},
        logger: {init() {}, info() {}, error() {}}, version: {console: 5, init() {}},
        FW_VERSION: '14.23', SUPPORTED_FIRMWARES: ['14.23'], OFFSETS: {firmware: '14.23'},
        GEOMETRY: {firmware: '14.23', calibrated: true}, fontranges_main: async () => ({ok, verdict: 'test'}),
        fetch() { throw new Error('No payload download in the JB page'); },
        native_syscall() { throw new Error('No native sender calls in the JB page'); },
      });
      vm.runInContext(code, context);
      vm.runInContext('load_script = async () => {}; show_firmware = () => {}; show_success = () => {};', context);
      await vm.runInContext('main()', context);
      assert.equal(navigations.length, ok ? 1 : 0);
      if (ok) assert.equal(navigations[0], new URL('send-pldmgr.html', href).href);
    }
  }
});
