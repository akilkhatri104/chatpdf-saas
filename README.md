# chatpdf-saas

Lightweight SaaS for conversational PDF search and QA built with Next.js and modern vector/LLM tooling.

Live demo: https://chatpdf-saas-bay.vercel.app

## Quick overview
This app lets users upload PDF documents, creates vector embeddings, and provides a chat-style interface to ask questions over documents. It includes user auth, storage, optional payments, and uses common vector DB and LLM tooling.

## Features
- Upload and parse PDFs (pdf-parse)
- Chunking and text-splitting for embeddings
- Vector storage and retrieval (Pinecone / other)
- Conversational QA over documents (LLM + retrieval)
- User authentication (Clerk)
- File storage (S3-compatible) and optional Neon DB for metadata
- Payment integration (Razorpay) — optional
- Admin/usage dashboard hooks
- Drizzle ORM for DB schema management
- Streaming responses and a modern React UI

## Tech stack
- Next.js (app router)
- React 19 + TypeScript
- TailwindCSS
- LangChain / @langchain packages
- Pinecone (vector DB) or alternative
- AWS S3 (or S3-compatible) for file storage
- NeonDB + Drizzle ORM for relational metadata
- Clerk for authentication
- Razorpay for payments (optional)
- PDF parsing with pdf-parse
- Other libs: axios, md5, nanoid, react-dropzone

## Requirements
- Node.js 22.13+ (required by the updated PDF and AI dependencies)
- npm / pnpm / yarn
- Access keys for any external services you plan to use (Pinecone, S3, Clerk, Razorpay, OpenAI/Google GenAI)

## Installation (local)
1. Clone the repo:
   git clone https://github.com/akilkhatri104/chatpdf-saas.git
   cd chatpdf-saas

2. Install dependencies:
   npm install
   # or
   pnpm install
   # or
   yarn

3. Create a .env.local in the project root and add required variables (example below).

4. Apply the database migrations:
   npx drizzle-kit migrate

5. Run development server:
   npm run dev
   Visit http://localhost:3000

Note: The dev script sets NODE_OPTIONS on Windows. On other platforms you may want to run:
NODE_OPTIONS="--max-old-space-size=8192" next dev

## Example .env.local (replace values)

```bash
# Clerk configuration for Next.js application
NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY=
CLERK_SECRET_KEY=
NEXT_PUBLIC_CLERK_SIGN_IN_URL=
NEXT_PUBLIC_CLERK_SIGN_UP_URL=
NEXT_PUBLIC_CLERK_SIGN_UP_FALLBACK_REDIRECT_URL=
NEXT_PUBLIC_CLERK_SIGN_IN_FALLBACK_REDIRECT_URL=

# NeonDB
DATABASE_URL=

# AWS S3 (server only)
AWS_BUCKET_NAME=
AWS_REGION=
# Optional when the server uses an IAM role or an AWS profile
AWS_ACCESS_KEY_ID=
AWS_SECRET_ACCESS_KEY=

# PineconeDB
PINECONE_ENVIRONMENT=
PINECONE_API_KEY=
PINECONE_INDEX=

# GEMINI
GOOGLE_GENERATIVE_AI_API_KEY=
GOOGLE_GENERATIVE_AI_EMBEDDING_MODEL=
GOOGLE_GENERATIVE_AI_LLM_MODEL=

# RazorPay
NEXT_PUBLIC_RAZORPAY_KEY_ID=
RAZORPAY_KEY_SECRET=
RAZORPAY_PRO_PLAN_ID=
RAZORPAY_WEBHOOK_SECRET=

# Base URL
NEXT_PUBLIC_BASE_URL=
```

### S3 uploads

The browser obtains a five-minute S3 POST policy for a single PDF from the app. Set
`AWS_BUCKET_NAME` and `AWS_REGION` on the server. Prefer a least-privilege IAM
role with `s3:PutObject`, `s3:GetObject`, and `s3:DeleteObject` for the
`uploads/*` prefix. When using environment credentials, provide
`AWS_ACCESS_KEY_ID` and `AWS_SECRET_ACCESS_KEY` on the server. Omit both when
using an IAM role or profile.

In the S3 bucket's CORS configuration, allow `POST` from your exact app origin.
For example, append this rule and replace the example origin with your own.

```json
[
  {
    "AllowedOrigins": ["https://chat.example.com", "http://localhost:3000"],
    "AllowedMethods": ["POST"],
    "AllowedHeaders": ["Content-Type"]
  }
]
```

Revoke any AWS access key previously used by the browser uploader. Replace
the old public AWS variables in your local and deployment configuration, then
rebuild and redeploy.

## Running in production

Dependency validation: `npm ci`, `npm test`, `npm run typecheck`, `npm run lint`, and `npm audit`.
The build also checks TypeScript and ESLint. Configure the service environment variables before building.

Security overrides keep Next.js 15 on patched PostCSS, update the legacy Drizzle loader's
esbuild, patch the TypeScript ESLint glob matcher, and keep math/diagram rendering on
KaTeX 0.18.2 or newer. Recheck these overrides when upgrading their parent packages.

1. Build:
   npm run build

2. Start:
   npm start

Deploy to platforms like Vercel, DigitalOcean App Platform, or your own server. Example live deployment: https://chatpdf-saas-yji4j.ondigitalocean.app/

## Database & migrations

On a new database, apply the checked-in migrations with `npx drizzle-kit migrate`. If your existing database was initialized with `npm run db:push`, apply `drizzle/0001_billing_and_pdf_quota.sql` before deploying the billing update.

## Razorpay subscriptions

Configure the Razorpay key ID, key secret, webhook secret, and recurring Pro plan ID. Point Razorpay's subscription webhooks at `/api/webhook/razorpay` and enable authenticated, activated, charged, completed, updated, pending, halted, cancelled, paused, and resumed events. Use credentials, a plan, and a webhook from the same Razorpay mode.

In Razorpay Test Mode, check successful checkout, dismissal, failed payment, delayed activation, and cancellation. A verified paid billing cycle unlocks unlimited PDF uploads. Free accounts get one processed PDF per UTC day. Deleting a chat does not reset the allowance.

## Usage (typical flow)
1. Sign in (Clerk).
2. Upload one or more PDF files.
3. The app parses, chunks, and stores embeddings in your vector DB.
4. Ask questions in the chat — the app retrieves relevant chunks and queries the LLM.

