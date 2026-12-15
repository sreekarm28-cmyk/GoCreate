# GoCreate

GoCreate is a web app for creating and editing images through chat. Describe an image to create it. When you like a result and want to change one detail, choose that image, describe the change, and compare the edit with the original. Both versions stay in the chat so you can come back later.

## Version 1

- **Create images in chat.** Describe what you want. Long prompts wrap as you type. Press **Enter** to send or **Shift+Enter** to add a line break. GoCreate chooses an image model and shows the result in the conversation.
- **Choose what to work on.** After the first image, pressing Send without a selection opens the picker. Choose **New image** to start a different design, select a numbered image to edit it, or attach a file to edit that file.
- **Edit one image at a time.** Choose a numbered image above the chat or upload one PNG, JPEG, or WebP file up to 8 MB. GoCreate keeps the original and gives the edited result its own image number.
- **Track each image and its edits.** GoCreate saves what you requested, the instruction it sent to the model, and which image an edit came from. See [how this works with several images in one chat](#how-gocreate-keeps-track-of-images).
- **Sign in and reopen saved chats.** Create a local account and sign in to see your saved conversations in the sidebar. You can also customize your profile and photo in the browser.
- **Zoom and compare.** Double-click a result or select **Zoom** to inspect it in a larger viewer. Open **Compare** to see two to four images from the same chat side by side.
- **Find images in My Gallery.** Browse uploads, generated images, and edits across your chats. Each image shows its date and chat number and links back to that conversation.
- **Retry after an error.** GoCreate shows the error in chat and restores your prompt and image selection if you haven't started another message.

## Version 2

1. **Combine two or more images into a new design.** A user could select two or more images and say, “Use the layout from Image 1 and the colors from Image 2 to make a new poster.” GoCreate would send both images as examples for the model to work from and save which images informed the result.
2. **Talk through an idea before making an image.** A user could ask, “Give me three poster ideas for a sci-fi thriller.” GoCreate would suggest ideas, compare how well they fit the goal, and refine the user's choice over several messages. It would generate the image when the user asks.
3. **Remember decisions for each design.** GoCreate would keep the discussion in a draft before the image exists, then link it to the finished design. When the user later says “Make the title bigger,” GoCreate could pull in earlier decisions for that image, such as keeping the title white or leaving space for credits. Each design would keep its own history, even when several are discussed in one chat.
4. **Make a short video from a finished image.** A user could turn a poster they already like into an animated teaser.

## How GoCreate keeps track of images

Imagine you have three posters in one chat. “Make the title red” could apply to any of them. Select **Image 2** to give GoCreate a clear target. The edited poster appears as **Image 4**, with a saved link back to Image 2. When you reopen the chat, you can compare both or choose either one for another edit.

In V1, the editor receives the selected image and the current edit instruction. GoCreate saves the record of how each version was made. V2 would use that record to bring earlier design decisions into the next edit.

## Run locally

1. Install Node.js 22.18 or later and clone this repository.
2. Copy `.env.example` to `.env`. Set `CLOUDFLARE_ACCOUNT_ID` and `CLOUDFLARE_API_TOKEN` for Cloudflare Workers AI. `PORT` is optional and defaults to `8000`.
3. Run `npm run start:server` from the project folder and open the local address printed in the terminal.
4. Choose **Create an account** to start.

The Node.js server uses GPT-OSS 20B to choose among five image generation models and FLUX.2 Klein 4B for edits. It creates the local SQLite database at startup and stores image files in `data/images/`.

## Assignment status

I attempted to connect GoCreate to the fal Agent API, but I couldn't get it working with my account. The smallest fal credit purchase shown to me was $10, which was outside my budget for this assignment. I used Cloudflare Workers AI to build the image creation and editing flow, so the fal Agent SDK requirement remains unmet.

If you’re able to consider an alternative implementation, I’d appreciate you reviewing this version. It shows the workflow I prioritized for users: create an image in chat, edit a specific version, compare the results, and return to them later.
