# S3 upload and chat authorization report

This change removes the AWS signing secret from the browser upload path and enforces chat ownership in the message history, AI reply, and deletion APIs. Existing chat records work with the new ownership checks. The security changes introduce no database schema changes. The concurrent billing refactor adds a separate quota table.

## S3 uploads

The client-side `s3.ts` requests an upload authorization from `POST /api/uploads`, then posts the PDF directly to S3 with the returned form fields. The AWS SDK and signing credentials live in the server-only `s3-server.ts`. The route requires a Clerk session, checks the existing upload quota, and issues a five-minute POST policy for one server-generated object key. S3 enforces the exact key, PDF content type, and 10 MiB size limit. The PDF parser validates the uploaded content during ingestion.

Each new object key is under a prefix derived from the authenticated user ID. The create-chat route checks that prefix and the key format before accessing S3 or Pinecone. Rejected requests cannot trigger S3 cleanup using a caller-supplied key. Ingestion reads the bounded S3 object into memory, removing the need for an object-key-derived temporary path. [Browser upload](src/lib/s3.ts) · [Upload authorization](src/app/api/uploads/route.ts) · [Server S3 client](src/lib/s3-server.ts) · [Create chat](src/app/api/create-chat/route.ts)

AWS supports temporary, limited-scope browser credentials through Cognito Identity or federation. This app uses a narrower permission because the browser needs to upload one object at a time. The signed form grants permission to submit that upload until expiry. It can be reused for the same key during that period, so treat it as a short-lived bearer permission. Keep long-lived AWS keys and the signing secret on the server. [AWS browser credentials](https://docs.aws.amazon.com/sdk-for-javascript/v3/developer-guide/setting-credentials-browser.html) · [S3 POST policies](https://docs.aws.amazon.com/AmazonS3/latest/developerguide/sigv4-HTTPPOSTConstructPolicy.html)

## Chat ownership

The three chat APIs apply the authenticated Clerk user ID together with the chat ID. Message history is selected only through an owned chat. AI generation checks ownership before retrieving PDF context, calling the model, or saving messages. Deletion places the owner-scoped message and chat deletes in one database transaction and only calls S3 and Pinecone when it deleted an owned chat. Without a session, the handlers return `401`. A missing chat and a chat owned by another account both return `404`. [History](src/app/api/get-messages/route.ts) · [AI reply](src/app/api/chat/route.ts) · [Deletion](src/app/api/delete-chat/route.ts)

## Rollout

1. Revoke the AWS key previously exposed in a browser bundle. If it was deployed, review available AWS activity logs for that key. Configure the server with a least-privilege IAM role or replacement server credentials. Never copy the exposed key into the new variables.
2. Set `AWS_BUCKET_NAME` and `AWS_REGION` on the server and allow S3 `POST` from the app's exact origin in the bucket's CORS configuration. Remove the old public AWS environment variables, then rebuild and redeploy. [Configuration and CORS example](README.md#s3-uploads)
3. In staging, upload a PDF and confirm that the owner can open the chat, ask a question, and delete it. Verify the same chat is unavailable to a second staging account. If the old upload flow was deployed, review historical rows for document keys shared across accounts.

The PDF viewer uses a direct S3 object URL. If the bucket grants public reads, a direct object URL can be used independently of the chat APIs. Private PDF viewing requires an owner-authorized delivery path before turning off public reads for that viewer. [PDF viewer](src/components/PDFViewer.tsx)

## Verification

- All seven local tests passed. The new tests use two fictional accounts and check the owner predicate in the SQL emitted by Drizzle. They also check that denied requests skip PDF and AI service calls, and that the signed S3 policy contains the intended key, expiry, size limit, and content type.
- The security build passed TypeScript and the production build before the concurrent billing refactor. ESLint reported eight existing warnings and zero errors. The combined code passed the security tests. The latest whole-project type-check at the time of writing reported unresolved subscription UI imports and generated types for a removed admin page.
- The passing production build produced 433 browser artifacts. A scan found no AWS access key or secret values from the old local configuration or the dummy build credentials.
- The checks used local fixtures. Live AWS, deployed CORS, and staging account behavior still need rollout verification. [Security tests](tests/security.test.mjs)
