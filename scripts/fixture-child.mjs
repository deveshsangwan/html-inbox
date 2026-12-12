// A child can exit while descendants still hold its pipes. Join the native close event,
// with time for graceful shutdown before escalation. Callers retain evidence on deadline.
export async function waitForFixtureClose(closed, forceClose) {
  const forceTimer = setTimeout(forceClose, 3000);
  let deadlineTimer;
  const deadline = new Promise((resolve) => { deadlineTimer = setTimeout(resolve, 6000); });

  try {
    return await Promise.race([closed, deadline]);
  } finally {
    clearTimeout(forceTimer);
    clearTimeout(deadlineTimer);
  }
}
