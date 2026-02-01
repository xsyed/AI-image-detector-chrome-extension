import express from 'express';
import multer from 'multer';
import { analyzeImage } from '../services/openrouter';

const router = express.Router();

// Multer configuration - use memory storage
const storage = multer.memoryStorage();

const upload = multer({
  storage,
  fileFilter: (req, file, cb) => {
    const allowedTypes = ['image/jpeg', 'image/jpg', 'image/png', 'image/webp'];
    if (allowedTypes.includes(file.mimetype)) {
      cb(null, true);
    } else {
      cb(new Error('Invalid file type. Only JPEG, PNG, and WebP are allowed.'));
    }
  },
  limits: {
    fileSize: 10 * 1024 * 1024, // 10MB limit
  },
});

// POST /api/images/upload
router.post('/upload', upload.single('image'), async (req, res) => {
  try {
    if (!req.file) {
      return res.status(400).json({
        success: false,
        error: 'No image file provided',
      });
    }

    // Analyze image with Qwen API
    const analysis = await analyzeImage(
      req.file.buffer,
      req.file.mimetype
    );

    // Return analysis result
    res.json({
      success: true,
      analysis: {
        isAiGenerated: analysis.isAiGenerated,
        confidence: analysis.confidence,
        description: analysis.description,
      },
      sourceUrl: req.body.sourceUrl || 'unknown',
      timestamp: req.body.timestamp || new Date().toISOString(),
    });
  } catch (error: any) {
    console.error('Analysis error:', error);

    // Return error with specific message
    res.status(500).json({
      success: false,
      error: error.message || 'Analysis failed',
    });
  }
});

export default router;
