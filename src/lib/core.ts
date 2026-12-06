import {createHash,randomBytes} from 'node:crypto';
export const origin = process.env.APP_ORIGIN || (process.env.NODE_ENV==='production'?'https://www.kagimo.app':'http://localhost:3000');
export const rpID = process.env.RP_ID || (process.env.NODE_ENV==='production'?'kagimo.app':'localhost');
export const secure = new URL(origin).protocol === 'https:';
export const hash = (value: string) => createHash('sha256').update(value).digest('hex');
export const secret = () => randomBytes(32).toString('base64url');
export class HttpError extends Error {
 constructor(public status: number, message: string, public code?: string, public details?: {organization?:string}) { super(message); }
}
export function assert(value: unknown, message: string, status = 400): asserts value { if (!value) throw new HttpError(status, message); }
