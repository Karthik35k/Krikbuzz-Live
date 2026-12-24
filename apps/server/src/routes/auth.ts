import { Router } from "express";
import { z } from "zod";
import { asyncHandler } from "../middleware/errorHandler.js";
import { requireAuth } from "../middleware/auth.js";
import { getUserById, loginUser, signupUser } from "../services/authService.js";

const router = Router();

const signupSchema = z.object({
  email: z.string().trim().email("Please provide a valid email address").max(255),
  password: z
    .string()
    .min(6, "Password must be at least 6 characters")
    .max(128, "Password must be at most 128 characters"),
  name: z
    .string()
    .trim()
    .min(2, "Name must be at least 2 characters")
    .max(80, "Name must be at most 80 characters"),
});

const loginSchema = z.object({
  email: z.string().trim().email("Please provide a valid email address").max(255),
  password: z.string().min(1, "Password is required").max(128),
});

router.post(
  "/signup",
  asyncHandler(async (req, res) => {
    const body = signupSchema.parse(req.body);
    const result = await signupUser(body);
    res.status(201).json(result);
  })
);

router.post(
  "/login",
  asyncHandler(async (req, res) => {
    const body = loginSchema.parse(req.body);
    const result = await loginUser(body);
    res.status(200).json(result);
  })
);

router.get(
  "/me",
  requireAuth,
  asyncHandler(async (req, res) => {
    const user = await getUserById(req.user!.userId);
    res.status(200).json({ user });
  })
);

export const authRouter = router;
