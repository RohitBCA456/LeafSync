import { redisClient } from "../config/redis.config.js";

const MAX_ATTEMPTS = 5;

export const verifyOtpCode = async (email: string, inputOtp: string): Promise<boolean> => {
  const key = `otp:${email}`;
  const attemptsKey = `otp_attempts:${email}`;

  const attempts = await redisClient.incr(attemptsKey);
  if (attempts === 1) await redisClient.expire(attemptsKey, 600);
  if (attempts > MAX_ATTEMPTS) {
    await redisClient.del(key);
    return false;
  }

  if ((await redisClient.get(key)) !== inputOtp) return false;

  // del returns 1 for only one of two concurrent requests
  const used = await redisClient.del(key);
  await redisClient.del(attemptsKey);
  return used === 1;
};
