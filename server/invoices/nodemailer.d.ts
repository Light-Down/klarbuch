// Nur, was der Versand braucht: nodemailer bringt keine eigenen Typen mit.
declare module 'nodemailer' {
  export interface SentMail { accepted?: unknown[]; messageId?: string; message?: unknown }
  export interface Transport { verify(): Promise<unknown>; sendMail(message: object): Promise<SentMail>; close?(): void }
  const nodemailer: { createTransport(options: object): Transport };
  export default nodemailer;
}
