
// this is user services 
// auth.service.js 

const bcrypt = require('bcryptjs');
const userRepository = require('../../repositories/user/user.repository');
const CustomExceptions = require('../../middleware/CustomExceptions')
const responseBuilder = require('../../utils/response.builder')



const {
  generateAccessToken,
  generateRefreshToken,
  verifyRefreshToken
} = require('../../utils/jwt');


const { authPlugins } = require('mysql2');

// Normalize Tanzanian phone numbers to 255XXXXXXXXX.
// Accepts 9 digits (712345678), 0XXXXXXXXX, +255XXXXXXXXX, or 255XXXXXXXXX.
const normalizePhoneNumber = (phone) => {
  let cleaned = String(phone || '').replace(/\D/g, '');

  if (cleaned.startsWith('255')) {
    return cleaned;
  }
  if (cleaned.startsWith('0') && cleaned.length === 10) {
    return '255' + cleaned.substring(1);
  }
  if (cleaned.length === 9) {
    return '255' + cleaned;
  }
  return cleaned;
};



const registerUser = async (email, phone_number, password, promo_code = null) => {

if (!phone_number || !password) {
  throw new CustomExceptions('Phone number and password are required',400)
  
}

// Email ni OPTIONAL. Kama haijatolewa (au ni tupu), tunahifadhi null
// (sio empty string) ili unique index isizuie watumiaji wengi wasio na email.
const trimmedEmail = email && String(email).trim() !== ''
  ? String(email).trim().toLowerCase()
  : null;
const rawPhoneNumber = String(phone_number).trim();
const trimmedPhonNumber = normalizePhoneNumber(rawPhoneNumber);

// Basic email validation (server-side) - only when email is provided.
const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
if (trimmedEmail && !emailPattern.test(trimmedEmail)) {
  throw new CustomExceptions('Please enter a valid email address',400);
}

  // Kagua account iliyopo kwa namba iliyo-normalize, na pia ile ya awali
  // (kwa account za zamani zilizosajiliwa bila 255).
  let existingUser = await userRepository.findByPhone(trimmedPhonNumber);
  if (!existingUser && rawPhoneNumber !== trimmedPhonNumber) {
    existingUser = await userRepository.findByPhone(rawPhoneNumber);
  }

  if (existingUser) {
    throw new CustomExceptions(`User with ${trimmedPhonNumber}  alredy exist`,400);
  }

  if (trimmedEmail) {
    const existingEmail = await userRepository.findByEmail(trimmedEmail);
    if (existingEmail) {
      throw new CustomExceptions('This email address is already registered',400);
    }
  }

  const hashedPassword = await bcrypt.hash(password, 10);

  const trimmedPromoCode = promo_code ? String(promo_code).trim().toUpperCase() : null;

  const user = await userRepository.createUser({
    email: trimmedEmail,
    phone_number:trimmedPhonNumber,
    password: hashedPassword,
    promo_code: trimmedPromoCode || null
  });


    // . Generate tokens
  const accessToken = generateAccessToken(user);
  const refreshToken = generateRefreshToken(user);


  return responseBuilder.success({
    status:201,
    message:'User created successfully',
    data:{
      user:{
        id:user.id,
        email:user.email,
        phone_number:user.phone_number,
        role:user.role,
        status:user.status,
        balance:user.balance,
        created_at:user.createdAt
      },
      tokens:{
        access_token:accessToken,
        refresh_token:refreshToken
      }
    }
  })
};

async function loginUser(phone_number, password) {

if (!phone_number || !password) {
  throw new CustomExceptions('All fields are required',400)
  
}
  
const normalizedPhone = normalizePhoneNumber(phone_number);

// Tafuta kwa namba iliyo-normalize (255...), kisha fallback kwa ile ya awali
// ili account za zamani ziweze kuingia.
let user = await userRepository.findByPhone(normalizedPhone);
if (!user && String(phone_number).trim() !== normalizedPhone) {
  user = await userRepository.findByPhone(String(phone_number).trim());
}

if (!user) {
  throw new CustomExceptions(`User with ${normalizedPhone}  not exist`,401)
  
}

  const passwordmatch = await bcrypt.compare(password, user.password);

  if (!passwordmatch) {
    throw new CustomExceptions('Invalid phone number or password', 401);
  }

 

  const accessToken = generateAccessToken(user);
  const refreshToken = generateRefreshToken(user);

  return responseBuilder.success({
    status:200,
    message:"User login successfully",
    data:{
      user:{
        id: user.id,
        email: user.email,
        phone_number: user.phone_number,
        role: user.role,
        status: user.status,
        balance: user.balance,
        created_at: user.createdAt
      },
      tokens:{
        access_token:accessToken,
        refresh_token:refreshToken
      }
    }
  })
 
};

const refreshAccessToken = async (refreshToken) => {

  if (!refreshToken) {
    throw new Error('Refresh token required');
  }

  const decoded = verifyRefreshToken(refreshToken);

  const user = await userRepository.findById(decoded.id);

  if (!user) {
    throw new Error('User not found');
  }

  const newAccessToken = generateAccessToken(user);

  return {
    accessToken: newAccessToken
  };
};








const getProfile = async (userId) => {
  const user = await userRepository.findById(userId);
  if (!user) {
    throw new Error('User not found');
  }

  return {
    id: user.id,
    email: user.email,
    phone_number: user.phone_number,
    balance: user.balance,
    role: user.role,
    status: user.status,
    created_at: user.createdAt,
    updated_at: user.updatedAt
  };
};

const forgotPasswordRequest = async (phone_number) => {
  // Check if user exists with this phone number
  const user = await userRepository.findByPhone(phone_number);
  
  if (!user) {
    throw new Error('Phone number not found');
  }

  // Return success without revealing if user exists (security)
  return {
    success: true,
    message: 'If phone number exists, you can reset your password',
    userId: user.id // This will be used for reset
  };
};

const resetPassword = async (userId, newPassword, confirmPassword) => {
  // Check if passwords match
  if (newPassword !== confirmPassword) {
    throw new Error('Passwords do not match');
  }

  // Validate password strength (minimum length)
  if (!newPassword || newPassword.length < 4) {
    throw new Error('Password must be at least 4 characters');
  }

  // Check if user exists
  const user = await userRepository.findById(userId);
  if (!user) {
    throw new Error('User not found');
  }

  // Hash the new password
  const hashedPassword = await bcrypt.hash(newPassword, 10);

  // Update password
  const updatedUser = await userRepository.updatePassword(userId, hashedPassword);

  return {
    success: true,
    message: 'Password reset successfully',
    phone_number: updatedUser.phone_number
  };
};

// Alternative: Single function that handles both steps
const changePasswordByPhone = async (phone_number, newPassword, confirmPassword) => {
  // First check if user exists
  const user = await userRepository.findByPhone(phone_number);
  
  if (!user) {
    throw new Error('Phone number not found');
  }

  // Check if passwords match
  if (newPassword !== confirmPassword) {
    throw new Error('Passwords do not match');
  }

  // Validate password strength
  if (!newPassword || newPassword.length < 4) {
    throw new Error('Password must be at least 4 characters');
  }

  // Hash the new password
  const hashedPassword = await bcrypt.hash(newPassword, 10);

  // Update password
  const updatedUser = await userRepository.updatePassword(user.id, hashedPassword);

  return {
    success: true,
    message: 'Password changed successfully',
    phone_number: updatedUser.phone_number
  };
};
















module.exports = {
  refreshAccessToken,

  registerUser,
  loginUser,

  getProfile,
  forgotPasswordRequest, 
  resetPassword,
  changePasswordByPhone ,
 
};