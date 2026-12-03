import express from 'express';
import AdminLog from '../models/AdminLog.js';

const router = express.Router();

router.get('/', async (req, res) => {
  try {

    const filter = req.userRole === 'Admin' ? {} : { userId: req.userId };
    const logs = await AdminLog.find(filter).sort({ timestamp: -1 }).limit(100);

    return res.json(logs);
  } catch (err) {
    console.error('Fetch admin logs error', err);
    return res.status(500).json({ message: 'Server error' });
  }
});

export default router;
