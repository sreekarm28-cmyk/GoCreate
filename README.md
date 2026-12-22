# GoCreate

GoCreate is a chat-based creative image app built with the fal Agent SDK. Describe an idea, generate an image, select a previous result for editing, or paint over the area you want to change. Original images and their edits remain in the conversation and gallery for later comparison.

[**Open the live GoCreate app**](https://gocreate.onrender.com/#chat)

## Version 1

- **Create images in chat.** Describe what you want. Fal Agent chooses from the approved generation models. Press **Enter** to send or **Shift+Enter** to add a line break, and follow the progress in the conversation.
- **Improve a draft prompt.** The optional sparkle button offers a rewrite or asks for a missing detail. You decide whether to use the suggestion before sending.
- **Choose what to work on.** After the first image, pressing Send without a selection opens the picker. Choose **New image** to start a different design, select a numbered image to edit it, or attach a file to edit that file.
- **Edit one image at a time.** Choose a numbered image above the chat or upload one PNG, JPEG, or WebP file up to 8 MB. GoCreate keeps the original and gives the edited result its own image number.
- **Mark an area to edit.** Click **Mark area** above the chat input, select or upload an image, and use the adjustable brush, Undo and Clear to identify a region. Click **Use marked area** and describe the change. The original and marked reference are sent to Fal as visual guidance for the edit. Results may vary outside the marked area.
- **Track each image and its edits.** GoCreate saves your request, the model used, and which image an edit came from. See [how this works with several images in one chat](#how-gocreate-keeps-track-of-images).
- **Sign in and manage saved chats.** Create a GoCreate account and sign in to see your conversations in the sidebar. Accounts, chats and images persist in the hosted app using Supabase. Delete a chat and its saved images after confirming. You can also customize your profile and photo in the browser.
- **Zoom and compare.** Double-click a result or select **Zoom** to inspect it in a larger viewer. Open **Compare** to see two to four images from the same chat side by side.
- **Find images in My Gallery.** Browse uploads, generated images, and edits across your chats. Each image shows its date and chat number and links back to that conversation.
- **Recover a stalled generation feed.** If the Fal stream disconnects or goes quiet, the server checks the original response ID for a finished result. This recovery continues the same request and saves its image when available.

## Fal Agent integration

The Node.js backend sends the user's prompt and any reference images to the fal Agent SDK. For new images, Fal receives these four permitted endpoints:

- `fal-ai/flux/schnell`
- `fal-ai/flux/dev`
- `google/nano-banana-2.1`
- `openai/gpt-image-2`

For edits and variations, Fal receives two permitted endpoints:

- `google/nano-banana-2.1/edit`
- `openai/gpt-image-2/edit`

GoCreate automatically approves a single verified image operation when Fal proposes an endpoint permitted for the task. If Fal proposes an endpoint outside that list, the server waits for confirmation that the pending attempt was cancelled, then retries once with Nano Banana 2.1 or Nano Banana 2.1 Edit. The retry preserves the user's prompt and references and requires an exact match to the selected fallback model.

The SDK streams response snapshots to the server, which forwards progress to the browser. Once the image result arrives, the server validates the model, downloads the image, saves the file and its database record, then returns an authenticated image URL to the chat.

## Version 2

1. **Combine two or more images into a new design.** A user could select two or more images and say, “Use the layout from Image 1 and the colors from Image 2 to make a new poster.” GoCreate would send both images as examples for the model to work from and save which images informed the result.
2. **Talk through an idea before making an image.** A user could ask, “Give me three poster ideas for a sci-fi thriller.” GoCreate would suggest ideas, compare how well they fit the goal, and refine the user's choice over several messages. It would generate the image when the user asks.
3. **Remember decisions for each design.** GoCreate would keep the discussion in a draft before the image exists, then link it to the finished design. When the user later says “Make the title bigger,” GoCreate could pull in earlier decisions for that image, such as keeping the title white or leaving space for credits. Each design would keep its own history, even when several are discussed in one chat.
4. **Make a short video from a finished image.** A user could turn a poster they already like into an animated teaser, subject to video model access.
5. **Resume saved generation jobs.** Persist in-progress requests so users can recover results after restarting the app.

## How GoCreate keeps track of images

Imagine you have three posters in one chat. “Make the title red” could apply to any of them. Select **Image 2** to give GoCreate a clear target. The edited poster appears as **Image 4**, with a saved link back to Image 2. When you reopen the chat, you can compare both or choose either one for another edit.

In V1, the editor receives the selected image and the current edit instruction. When a result is created, GoCreate links the messages since the previous generated result to that image and records which image was used for an edit. This makes the context for each design accessible within the same conversation. V2 would use those records to bring earlier design decisions into the next edit.

## Run locally

1. Install Node.js 22.22 or later, clone this repository, and run `npm ci`.
2. Copy `.env.example` to `.env` and set `FAL_KEY` to a key with fal Agent SDK access, storage access for reference images, and permission to use the listed models. `PORT` is optional and defaults to `8000`.
3. Run `npm run start:server` from the project folder and open the local address printed in the terminal.
4. Choose **Create an account** to start.

The server calls the fal Agent SDK for chat, image generation, and editing. It streams progress to the browser. By default, it creates `data/gocreate-agent.sqlite` and stores images in `data/images/` locally.

For the optional **Improve prompt** button, set `CLOUDFLARE_ACCOUNT_ID` and `CLOUDFLARE_API_TOKEN` in the server environment. The button uses GPT-OSS 20B on Cloudflare Workers AI.

Credentials, the local database, and saved user images are excluded from Git. An HTTP 401 response from Fal indicates an authentication problem, while HTTP 403 may indicate insufficient permissions.

## Render deployment

The included `render.yaml` defines a free Node.js web service. Alternatively, create a Render Web Service using this GitHub repository, set the build command to `npm ci`, the start command to `npm run start:server`, and the `HOST` environment variable to `0.0.0.0`. Render supplies the listening port automatically.

Create a Supabase project and set these server environment variables in Render:

| Variable | Value |
| --- | --- |
| `DATABASE_URL` | Supabase Session pooler PostgreSQL connection string (port 5432), with your database password |
| `SUPABASE_URL` | Supabase project URL |
| `SUPABASE_SECRET_KEY` | Supabase server-side secret key |
| `SUPABASE_STORAGE_BUCKET` | `gocreate-images` |
| `NODE_EXTRA_CA_CERTS` | `/etc/secrets/supabase-ca.crt` |
| `FAL_KEY` | fal Agent SDK key |

Download the database CA certificate from Supabase's Database Settings and add its PEM contents to a Render secret file named `supabase-ca.crt`. The Node.js server uses this certificate to verify the encrypted PostgreSQL connection.

On startup, GoCreate creates the five database tables if needed and initializes a private Supabase Storage bucket. The backend verifies account ownership before serving images. Accounts, chats, and images persist across Render service restarts. A fresh Supabase project starts with an empty history. Optional Cloudflare credentials enable prompt refinement.

## Validation

Earlier live Fal checks successfully generated an image with FLUX.1 Schnell and edited an image with Nano Banana 2.1 Edit. Local integration checks covered model routing and fallback, saved-image edits, uploads, marked references, image delivery, chat deletion, and recovery from a dropped Fal stream. The marked-area editing workflow has been checked locally with mocked Fal responses. A live marked-area edit remains to be verified with an authorized Fal key.

The Render deployment is live. Supabase PostgreSQL initialization and private image storage have been verified, including the transfer of existing accounts, conversations, image context and image files from the local database.
