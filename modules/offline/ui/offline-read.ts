export function observeOfflineRead<T>(read: Promise<T>, apply: (value: T) => void) {
  let active = true;
  read.then(value => {
    if (active) apply(value);
  }).catch(() => console.warn("Offline read failed"));
  return () => {
    active = false;
  };
}
