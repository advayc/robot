"""Bounded subprocess runner preserving streamed stdout/stderr in a durable log."""
from __future__ import annotations
import os
from pathlib import Path
import signal
import subprocess
import threading


def _tail(path,limit=24000):
    with Path(path).open("rb") as f:
        f.seek(0,os.SEEK_END)
        f.seek(max(0,f.tell()-limit))
        return f.read().decode("utf-8",errors="replace")


def run_logged(command, *, cwd, env, log_path, timeout):
    """Stream both channels, retain complete log, terminate whole POSIX process group.

    Raises TimeoutExpired/CalledProcessError with combined tagged output tail;
    the full log stays available at log_path even when a child times out.
    """
    if timeout<=0:
        raise ValueError("A positive subprocess time budget is required")
    args=[str(x) for x in command]
    log_path=Path(log_path)
    log_path.parent.mkdir(parents=True,exist_ok=True)
    cfg=dict(env)
    cfg["PYTHONUNBUFFERED"]="1"
    lock=threading.Lock()
    timed_out=False
    with log_path.open("w",encoding="utf-8",errors="replace") as log:
        log.write("COMMAND "+repr(args)+"\n")
        log.flush()
        process=subprocess.Popen(args,cwd=cwd,env=cfg,stdout=subprocess.PIPE,stderr=subprocess.PIPE,
                                 text=True,encoding="utf-8",errors="replace",bufsize=1,
                                 start_new_session=(os.name=="posix"))
        def drain(pipe,tag):
            with pipe:
                for line in pipe:
                    with lock:
                        log.write(f"[{tag}] "+line)
                        log.flush()
                        print(f"[{tag}] "+line,end="",flush=True)
        workers=[threading.Thread(target=drain,args=(pipe,tag),daemon=True)
                 for pipe,tag in ((process.stdout,"stdout"),(process.stderr,"stderr"))]
        for worker in workers:
            worker.start()
        try:
            process.wait(timeout=timeout)
        except subprocess.TimeoutExpired:
            timed_out=True
            # Subprocess trees can contain JIT compiler children, not just
            # Python. Terminate the process group where POSIX supports it.
            try:
                if os.name=="posix":
                    os.killpg(process.pid,signal.SIGTERM)
                else:
                    process.terminate()
            except ProcessLookupError:
                pass
            try:
                process.wait(timeout=5)
            except subprocess.TimeoutExpired:
                try:
                    if os.name=="posix":
                        os.killpg(process.pid,signal.SIGKILL)
                    else:
                        process.kill()
                except ProcessLookupError:
                    pass
                process.wait(timeout=5)
        finally:
            for worker in workers:
                worker.join(timeout=5)
        log.write(f"\nEXIT {process.returncode}; timedOut={timed_out}\n")
        log.flush()
    if timed_out:
        tail=_tail(log_path)
        print(f"Subprocess timed out after {timeout}s; complete stdout/stderr preserved in {log_path}",flush=True)
        raise subprocess.TimeoutExpired(args,timeout,output=tail)
    if process.returncode:
        tail=_tail(log_path)
        print(f"Subprocess failed; complete stdout/stderr preserved in {log_path}",flush=True)
        raise subprocess.CalledProcessError(process.returncode,args,output=tail)
    return process.returncode
