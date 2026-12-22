(async function () {
  function read_blob(blob) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(new Uint8Array(reader.result));
      reader.onerror = () => reject(reader.error || new Error('Unable to read pldmgr.elf'));
      reader.readAsArrayBuffer(blob);
    });
  }

  const response = await fetch('pldmgr.elf');
  if (!response.ok) throw new Error(`HTTP ${response.status}: pldmgr.elf`);
  const payload = await response.blob();
  const header = await read_blob(payload.slice(0, 4));
  if (payload.size < 0x1000 || header.length !== 4 || header[0] !== 0x7f || header[1] !== 0x45 || header[2] !== 0x4c || header[3] !== 0x46) {
    throw new Error('pldmgr.elf is not an ELF');
  }

  const mark = arena_mark();
  let fd = -1n;
  try {
    const address = malloc(16);
    write_buffer(address, new Uint8Array([16, AF_INET, 0x23, 0x3d, 127, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0]));
    const data = malloc(0x4000);
    const enable = malloc(4);
    write32(enable, 1);

    for (let attempt = 0; attempt < 40; attempt++) {
      fd = native_syscall(SYSCALL.socket, [AF_INET, SOCK_STREAM, 0]);
      if (fd < 0n) throw new Error('Unable to create elfldr socket');
      if (native_syscall(SYSCALL.connect, [fd, address, 16]) === 0n) break;
      native_syscall(SYSCALL.close, [fd]);
      fd = -1n;
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
    if (fd < 0n) throw new Error('elfldr is not listening on port 9021');
    if (native_syscall(SYSCALL.setsockopt, [fd, SOL_SOCKET, SO_NOSIGPIPE, enable, 4]) < 0n) {
      throw new Error('Unable to set SO_NOSIGPIPE on elfldr socket');
    }

    logger.info('Sending pldmgr.elf to elfldr...');
    for (let offset = 0; offset < payload.size;) {
      const chunk = await read_blob(payload.slice(offset, offset + 0x4000));
      if (!chunk.length) throw new Error('Unable to read pldmgr.elf chunk');
      write_buffer(data, chunk);
      let sent = 0;
      while (sent < chunk.length) {
        const written = Number(native_syscall(SYSCALL.write, [fd, data + sent, chunk.length - sent]));
        if (written <= 0 || written > chunk.length - sent) throw new Error(`pldmgr.elf socket write failed (${written})`);
        sent += written;
      }
      offset += chunk.length;
    }
    logger.info('pldmgr.elf sent');
  } finally {
    try {
      if (fd >= 0n) native_syscall(SYSCALL.close, [fd]);
    } finally {
      arena_release(mark);
    }
  }
})().catch((error) => logger.error(`Payload Manager: ${(error && error.message) || error}`));
