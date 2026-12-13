// Join the native close event: a process can exit while descendants still own its pipes.
// Only signal the ChildProcess this fixture spawned. Recorded PIDs are never signal targets.
export function superviseFixtureChild(child) {
  const errors = [];
  let nativeExit;
  let stderr = "";
  let teardownRequested = false;
  let closing;

  child.on("error", (error) => errors.push(error));
  child.stderr.on("data", (chunk) => { stderr = (stderr + chunk.toString()).slice(-16 * 1024); });
  child.once("exit", (code, signal) => {
    nativeExit = { code, signal, beforeTeardown: !teardownRequested };
  });
  const closed = new Promise((resolve) => child.once("close", (code, signal) => {
    resolve({ code, signal, beforeTeardown: !teardownRequested });
  }));

  function signalIfRunning(signal) {
    if (child.exitCode !== null || child.signalCode !== null) {
      return false;
    }

    try {
      if (!child.kill(signal)) {
        errors.push(new Error(`Fixture child ${child.pid} did not accept ${signal}`));
      }
    } catch (error) {
      errors.push(error);
    }

    return true;
  }

  async function shutdown({ stopRequested = false } = {}) {
    const hadExited = nativeExit !== undefined || child.exitCode !== null || child.signalCode !== null;
    // An external stop command can return after the child removes its signal handlers but before exit.
    if (!hadExited && !stopRequested) {
      teardownRequested = true;
      signalIfRunning("SIGTERM");
    }

    let forced = false;
    const forceTimer = setTimeout(() => { forced = signalIfRunning("SIGKILL"); }, 3000);
    let deadlineTimer;
    const deadline = new Promise((resolve) => { deadlineTimer = setTimeout(resolve, 6000); });
    let nativeClose;
    try {
      nativeClose = await Promise.race([closed, deadline]);
    } finally {
      clearTimeout(forceTimer);
      clearTimeout(deadlineTimer);
    }

    if (!nativeClose) {
      child.stdout?.destroy();
      child.stderr.destroy();
      child.unref();
    }

    return { pid: child.pid, teardownRequested, hadExited, nativeExit, nativeClose: nativeClose ?? "unjoined",
      forced, stderr, errors: [...errors] };
  }

  return {
    closed,
    get failure() { return errors[0]; },
    get stderr() { return stderr; },
    close(options) { return closing ??= shutdown(options); },
  };
}
