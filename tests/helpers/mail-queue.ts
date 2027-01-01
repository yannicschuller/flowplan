// What an action sent by e-mail, for tests that look at it right after.
//
// An action's mail goes out by itself once it is stored (dispatchMail,
// beside the answer). A flushMailQueue() of the test finds a mail that run
// has claimed already neither due nor sent, and returns before it is out: on
// PostgreSQL, where every query waits, that is a matter of luck. So wait for
// the run under way first, then send what else is due.
export async function mailsSent() {
  const { dispatchMail, flushMailQueue } = await import("../../lib/mail");
  await dispatchMail();
  await flushMailQueue(Date.now() + 1000);
}
