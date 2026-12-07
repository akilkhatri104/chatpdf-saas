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
- Cloudinary file storage and Neon DB for metadata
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
- Cloudinary for PDF storage
- NeonDB + Drizzle ORM for relational metadata
- Clerk for authentication
- Razorpay for payments (optional)
- PDF parsing with pdf-parse
- Other libs: axios, md5, nanoid, react-dropzone

## Requirements
- Node.js 22.13+ (required by the updated PDF and AI dependencies)
- npm / pnpm / yarn
- Access keys for any external services you plan to use (Pinecone, Cloudinary, Clerk, Razorpay, OpenAI/Google GenAI)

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

# Cloudinary (server only)
CLOUDINARY_CLOUD_NAME=
CLOUDINARY_API_KEY=
CLOUDINARY_API_SECRET=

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

### Cloudinary uploads

Set `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, and `CLOUDINARY_API_SECRET`
from your Cloudinary product environment in `.env.local` and in your deployment
settings. Copy the API Key and its paired API Secret from the API Keys page in
the Cloudinary Console. Use a product environment with dynamic folders. The app
signs direct browser uploads and saves each PDF as a raw asset in the `chatpdf/` folder.
The API secret stays on the server. The app checks the 10 MB limit before
authorizing the upload and again before indexing the stored PDF.

The in-app PDF viewer uses a Cloudinary delivery URL. If PDF delivery is
disabled, enable **Allow delivery of PDF and ZIP files** in the Security
settings of the Cloudinary Console. [Cloudinary PDF delivery docs](https://cloudinary.com/documentation/pdf_optimization#delivering_pdfs)

You can remove the `AWS_*` variables from your local and deployment settings
when switching to Cloudinary. Existing chats retain their messages and indexed
text. Their previews still depend on the original S3 URLs. Restoring an
unavailable preview requires a copy of the original PDF.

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

