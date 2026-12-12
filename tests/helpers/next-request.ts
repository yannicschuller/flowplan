// Exercise the same request-local cookie, header and after-work stores as the
// Node HTTP host. Keep the helper's name while upstream tests import it.
import { createHttpScope } from "../../modules/platform/http-context";

export async function inRequestScope<T>(req: Request, fn: () => Promise<T>): Promise<{ value: T; settled: Promise<unknown> }> {
  const scope = createHttpScope(req);
  try {
    const value = await scope.run(fn);
    if (value instanceof Response) scope.cookies.apply(value.headers);
    return { value, settled: scope.settle() };
  } catch (error) {
    await scope.settle();
    throw error;
  }
}
