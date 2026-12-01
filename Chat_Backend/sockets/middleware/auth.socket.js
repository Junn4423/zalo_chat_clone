import jwt from "jsonwebtoken";
import dotenv from "dotenv";
import User from '../../models/User.js';
import {CHAT_ACCESS_DENIED_MESSAGE, hasChatEntitlement} from '../../services/chatEntitlement.service.js';
dotenv.config({ quiet: true });

const JWT_SECRET = process.env.JWT_SECRET || "keyOfsof.vn";

export const socketAuthMiddleware = async (socket, next) => {
  const token = socket.handshake.auth?.token;
  if (!token) return next(new Error("Authentication error: No token"));

  try {
    const decoded = jwt.verify(token, JWT_SECRET);
    const user = await User.findOne({lv001: decoded.id}).select('chatApiDomain').lean();
    if (!user || !hasChatEntitlement(user.chatApiDomain)) {
      return next(new Error(CHAT_ACCESS_DENIED_MESSAGE));
    }

    socket.userId = decoded.id;
    socket.data.userId = decoded.id;
    socket.context = {
      userId: decoded.id,
      token,
    };
    // console.log(`✅ Authenticated: ${decoded.id}`);
    next();
  } catch (err) {
    console.error("❌ Invalid token:", err.message);
    next(new Error("Authentication error: Invalid token"));
  }
};


