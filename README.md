# AI Image Detector

Chrome extension + backend server detecting AI-generated images.

## Demo
![Demo GIF](./ai-extension-demo.gif)

### Important

- This project uses the OpenRouter API with the `qwen/qwen-2.5-vl-7b-instruct` image model for AI image detection. You need to create a free account on OpenRouter and obtain an API key to use the service.
- Please refer to the [OpenRouter website](https://openrouter.ai/) for more details on how to sign up and get your API key.
- Make sure to keep your API key secure and do not expose it publicly.
- This project is for educational purposes only. Use responsibly and respect privacy.

## Structure

### `/extension` - Chrome Extension
- **manifest.json** - Extension config (v3), permissions, content script setup
- **content.js** - Injects into all webpages. Finds images, sends to server, marks AI-generated
- **styles.css** - UI styling for detected AI images
- **icons/** - Extension icons (16x48x128px)

### `/server` - Express Backend
- **src/index.ts** - Main Express app, CORS configured for extension origin
- **src/routes/images.ts** - Image upload endpoint
- **src/services/openrouter.ts** - OpenRouter API integration for AI detection
- **qwen/qwen-2.5-vl-7b-instruct** image model from OpenRouter
- You need to create a free account on OpenRouter and get an API key to use the service.
- **uploads/** - Temp storage for uploaded images
- **package.json** - TypeScript, Express, Multer, dotenv, CORS

## Flow

1. Extension observes DOM, finds `<img>` tags
2. Sends image data to `http://localhost:3000/api/images/upload`
3. Server processes via OpenRouter API
4. Returns AI detection result
5. Extension marks images accordingly

## Setup

**Server:**
```bash
cd server
npm install
cp .env.example .env  # Add OPENROUTER_API_KEY
npm run start:dev
```

**Extension:**
1. `chrome://extensions` → Developer mode
2. Load unpacked → select `/extension`
3. Server must run at `localhost:3000`

## Requirements
- Node.js 18+
- Chrome browser
- OpenRouter API key

## DISCLAIMER
This project is for educational purposes only. Use responsibly and respect privacy.