import { createHmac, timingSafeEqual } from "node:crypto";

export function verifyRazorpaySignature(payload: string, signature: string, secret: string) {
    if (!secret || !/^[a-f0-9]{64}$/i.test(signature)) return false;
    const expected = createHmac("sha256", secret).update(payload).digest();
    return timingSafeEqual(expected, Buffer.from(signature, "hex"));
}
