export interface MdrVersionState {
  readonly version: Ref<string>;
}

export function useMdrVersion(): MdrVersionState {
  const { mdrVersion } = useRuntimeConfig().public;
  return { version: ref(mdrVersion) };
}
