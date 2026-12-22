(function () {
  const payload = new URL('pldmgr.elf', window.location.href).href;
  window.location.replace('http://127.0.0.1:9021/?uri=' + encodeURIComponent(payload));
})();
