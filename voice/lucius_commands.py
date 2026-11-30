"""Read private IPC without blocking observation of a remote SIP hang-up."""
import os,select

def command_lines(fd,disconnected,poll_seconds=.1,max_line_bytes=32768):
    pending=bytearray()
    while not disconnected():
        if b'\n' in pending:
            line,_,rest=pending.partition(b'\n')
            pending=bytearray(rest)
            if len(line)>max_line_bytes:raise ValueError('voice_command_too_large')
            yield line.decode('utf-8')
            continue
        if len(pending)>max_line_bytes:raise ValueError('voice_command_too_large')
        readable,_,_=select.select([fd],[],[],poll_seconds)
        if not readable:continue
        data=os.read(fd,65536)
        if not data:
            if pending:yield pending.decode('utf-8')
            return
        pending.extend(data)
