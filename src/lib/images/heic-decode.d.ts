// heic-decode ships without types.
declare module 'heic-decode' {
  type Decoded = { width: number; height: number; data: Uint8ClampedArray };
  type Lazy = { width: number; height: number; decode: () => Promise<Decoded> };
  type Many = Lazy[] & { dispose: () => void };
  const decode: {
    (input: { buffer: ArrayBufferLike | Uint8Array }): Promise<Decoded>;
    all(input: { buffer: ArrayBufferLike | Uint8Array }): Promise<Many>;
  };
  export default decode;
}
