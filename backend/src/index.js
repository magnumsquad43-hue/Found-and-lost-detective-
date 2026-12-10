require('dotenv').config({ path: '../.env' }); // Load .env from project root
const express = require('express');
const cors = require('cors');

const advisoryRoutes = require('./routes/advisory');

const app = express();
const port = process.env.PORT || 3000;

app.use(cors({ origin: process.env.CORS_ORIGIN || 'http://localhost:5173' }));
app.use(express.json());

// Health check
app.get('/api/health', (req, res) => {
  res.json({ status: 'ok' });
});

// Advisory Routes
app.use('/api/advisory', advisoryRoutes);

app.listen(port, () => {
  console.log(`Backend server running on port ${port}`);
});
