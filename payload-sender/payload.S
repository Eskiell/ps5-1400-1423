#ifndef PAYLOAD_FILE
#define PAYLOAD_FILE "../pldmgr.elf"
#endif

#ifdef __APPLE__
.section __TEXT,__const
.globl _pldmgr_payload
.globl _pldmgr_payload_end
_pldmgr_payload:
.incbin PAYLOAD_FILE
_pldmgr_payload_end:
#else
.section .rodata.pldmgr,"a",@progbits
.global pldmgr_payload
.global pldmgr_payload_end
.hidden pldmgr_payload
.hidden pldmgr_payload_end
pldmgr_payload:
.incbin PAYLOAD_FILE
pldmgr_payload_end:
.section .note.GNU-stack,"",@progbits
#endif
