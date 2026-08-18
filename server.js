require('dotenv').config();
const express = require('express');
const mongoose = require('mongoose');
const cors = require('cors');
const nodemailer = require('nodemailer');

const app = express();
const PORT = process.env.PORT || 5000;

// Middleware
app.use(cors());
app.use(express.json());

// MongoDB Connection
mongoose.connect(process.env.MONGO_URI)
  .then(() => console.log('Connected to MongoDB successfully'))
  .catch((error) => console.error('Error connecting to MongoDB:', error.message));

// ==========================================
// SCHEMAS & MODELS
// ==========================================

// 1. Marketplace Item Schema
const marketItemSchema = new mongoose.Schema({
  title: { type: String, required: true },
  price: { type: Number, required: true },
  category: { type: String, required: true },
  condition: { type: String, required: true },
  description: { type: String, required: true },
  sellerName: { type: String, required: true }
}, { timestamps: true });

const MarketItem = mongoose.model('MarketItem', marketItemSchema);

// 2. User Schema
const userSchema = new mongoose.Schema({
  name: { type: String, required: true },
  email: { type: String, required: true, unique: true },
  rollNo: { type: String, required: true, unique: true },
  branch: { type: String, required: true },
  password: { type: String, required: true },
  status: { type: String, default: 'verified' },
  role: { type: String, default: 'student' }
}, { timestamps: true });

const User = mongoose.model('User', userSchema);

// 3. OTP Schema (Expires automatically after 10 minutes)
const otpSchema = new mongoose.Schema({
  email: { type: String, required: true },
  otp: { type: String, required: true },
  createdAt: { type: Date, default: Date.now, expires: 600 } // 600 seconds = 10 minutes
});

const OTP = mongoose.model('OTP', otpSchema);

// ==========================================
// EMAIL TRANSPORTER CONFIGURATION
// ==========================================
// For sending real emails, add EMAIL_USER and EMAIL_PASS to your .env file
const transporter = nodemailer.createTransport({
  service: 'gmail',
  auth: {
    user: process.env.EMAIL_USER || '',
    pass: process.env.EMAIL_PASS || ''
  }
});

// Helper function to send OTP email
async function sendOTPEmail(targetEmail, otpCode) {
  if (process.env.EMAIL_USER && process.env.EMAIL_PASS) {
    const mailOptions = {
      from: `"CampusConnect Heritage" <${process.env.EMAIL_USER}>`,
      to: targetEmail,
      subject: 'Your CampusConnect Verification Code',
      html: `
        <div style="font-family: Arial, sans-serif; padding: 20px; color: #333;">
          <h2 style="color: #4f46e5;">CampusConnect Verification</h2>
          <p>Use the OTP code below to verify your Heritage Institute student account:</p>
          <div style="font-size: 28px; font-weight: bold; letter-spacing: 4px; color: #4f46e5; margin: 20px 0;">
            ${otpCode}
          </div>
          <p style="color: #666; font-size: 12px;">This OTP is valid for 10 minutes. Do not share this code with anyone.</p>
        </div>
      `
    };
    await transporter.sendMail(mailOptions);
  } else {
    // Fallback during local development
    console.log(`\n========================================`);
    console.log(`[LOCAL DEV OTP] Email: ${targetEmail} | OTP: ${otpCode}`);
    console.log(`========================================\n`);
  }
}

// ==========================================
// AUTHENTICATION & SECURITY ROUTES
// ==========================================
// Admin Check Helper
const requireAdmin = async (req, res, next) => {
  const { adminEmail } = req.headers;
  const user = await User.findOne({ email: adminEmail });
  if (!user || user.role !== 'admin') {
    return res.status(403).json({ message: "Admin access required." });
  }
  next();
};

// Example Admin API: Fetch all pending student verifications
app.get('/api/admin/pending-users', requireAdmin, async (req, res) => {
  try {
    const pendingUsers = await User.find({ status: 'pending' });
    res.json(pendingUsers);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});
// STEP 1: Request OTP for Registration
app.post('/api/auth/send-otp', async (req, res) => {
  try {
    const { email, rollNo } = req.body;

    // Security Check 1: Strict Domain Check
    const normalizedEmail = email.trim().toLowerCase();
    if (!normalizedEmail.endsWith('@heritageit.edu.in')) {
      return res.status(403).json({ 
        message: 'Access Denied: Only @heritageit.edu.in student email addresses are allowed.' 
      });
    }

    // Security Check 2: Pure Numeric Roll Number Check (7 to 12 digits)
    const rollNoRegex = /^[0-9]{7,12}$/;
    if (!rollNoRegex.test(rollNo.trim())) {
      return res.status(400).json({ 
        message: 'Invalid Roll Number: Heritage roll numbers must consist only of numbers (7-12 digits).' 
      });
    }

    // Security Check 3: Check if user already registered
    const existingUser = await User.findOne({ 
      $or: [{ email: normalizedEmail }, { rollNo: rollNo.trim() }] 
    });
    if (existingUser) {
      return res.status(400).json({ message: 'A student with this Email or Roll Number is already registered.' });
    }

    // Generate random 6-digit OTP
    const generatedOTP = Math.floor(100000 + Math.random() * 900000).toString();

    // Remove any previous pending OTP for this email and save the new one
    await OTP.deleteMany({ email: normalizedEmail });
    await OTP.create({ email: normalizedEmail, otp: generatedOTP });

    // Send email or log to console
    await sendOTPEmail(normalizedEmail, generatedOTP);

    res.status(200).json({ 
      message: 'OTP has been dispatched to your official Heritage email address.' 
    });
  } catch (error) {
    res.status(500).json({ message: 'Failed to generate verification OTP', error: error.message });
  }
});

// STEP 2: Verify OTP & Complete Registration
app.post('/api/auth/register-verify', async (req, res) => {
  try {
    const { name, email, rollNo, branch, password, otp } = req.body;
    const normalizedEmail = email.trim().toLowerCase();

    // Verify OTP against Database
    const record = await OTP.findOne({ email: normalizedEmail, otp: otp.trim() });
    if (!record) {
      return res.status(400).json({ message: 'Invalid or expired OTP code. Please try again.' });
    }

    // Clean up OTP record
    await OTP.deleteMany({ email: normalizedEmail });

    // Create and save verified student
    const newUser = new User({
      name: name.trim(),
      email: normalizedEmail,
      rollNo: rollNo.trim(),
      branch,
      password // Storing password
    });

    await newUser.save();
    res.status(201).json({ message: 'Registration verified and successful!', user: newUser });
  } catch (error) {
    res.status(400).json({ message: 'Registration could not be completed', error: error.message });
  }
});

// STEP 3: Student Login
app.post('/api/auth/login', async (req, res) => {
  try {
    const { email, password } = req.body;
    const user = await User.findOne({ email: email.trim().toLowerCase(), password });

    if (!user) {
      return res.status(401).json({ message: 'Incorrect email or password.' });
    }

    res.status(200).json(user);
  } catch (error) {
    res.status(500).json({ message: 'Login request failed', error: error.message });
  }
});

// ==========================================
// MARKETPLACE ROUTES
// ==========================================

app.get('/api/marketplace', async (req, res) => {
  try {
    const items = await MarketItem.find().sort({ createdAt: -1 });
    res.status(200).json(items);
  } catch (error) {
    res.status(500).json({ message: 'Failed to fetch items', error: error.message });
  }
});

app.post('/api/marketplace', async (req, res) => {
  try {
    const { title, price, category, condition, description, sellerName } = req.body;
    const newItem = new MarketItem({ title, price, category, condition, description, sellerName });
    const savedItem = await newItem.save();
    res.status(201).json(savedItem);
  } catch (error) {
    res.status(400).json({ message: 'Failed to create item', error: error.message });
  }
});
// GET: Fetch all verified users for the Directory (excluding passwords)
app.get('/api/users', async (req, res) => {
  try {
    // We only fetch users who are verified, and we specifically exclude their passwords!
    const users = await User.find({ status: 'verified' }).select('-password');
    res.status(200).json(users);
  } catch (error) {
    res.status(500).json({ message: 'Failed to fetch users', error: error.message });
  }
});
// Start Server
app.listen(PORT, () => {
  console.log(`Server is running on http://localhost:${PORT}`);
});