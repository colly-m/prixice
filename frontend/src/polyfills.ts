import { Buffer } from "buffer";

(window as any).Buffer = (window as any).Buffer || Buffer;
(globalThis as any).Buffer = (globalThis as any).Buffer || Buffer;
