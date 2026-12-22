import { redisClient } from "../config/redis.config.js";

export const routeKey = (driverUserId: number) => `driver:route:${driverUserId}`;
export const unifiedDocsKey = (managerId: number) => `manager:${managerId}:unifiedDocs`;

export const clearDriverRoute = (driverUserId: number) => redisClient.del(routeKey(driverUserId));
export const clearUnifiedDocs = (managerId: number) => redisClient.del(unifiedDocsKey(managerId));
