declare module 'jsqr' {
  type Options = {inversionAttempts?: 'dontInvert' | 'onlyInvert' | 'attemptBoth' | 'invertFirst'};
  function jsQR(data: Uint8ClampedArray, width: number, height: number, options?: Options): {data: string} | null;
  export default jsQR;
}
