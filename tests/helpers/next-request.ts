// Exercise the same request-local cookie, header and after-work stores as the
// Node HTTP host. Keep the helper's name while upstream tests import it.
import { createHttpScope } from "../../modules/platform/http-context";

// `onCookies` hears the Set-Cookie lines the handler writes (cookies().set /
// delete), as a browser would.
export async function inRequestScope<T>(
  req: Request,
  fn: () => Promise<T>,
  options: { onCookies?: (setCookie: string[]) => void } = {},
): Promise<{ value: T; settled: Promise<unknown> }> {
  const scope = createHttpScope(req);
  try {
    const value = await scope.run(fn);
    const written = new Headers();
    scope.cookies.apply(written);
    if (options.onCookies && written.getSetCookie().length) options.onCookies(written.getSetCookie());
    if (value instanceof Response) scope.cookies.apply(value.headers);
    return { value, settled: scope.settle() };
  } catch (error) {
    await scope.settle();
    throw error;
  }
}
