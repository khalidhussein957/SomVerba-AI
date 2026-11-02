import { z } from "zod";

const loginPasswordSchema = z
  .string()
  .min(8, "Password must be at least 8 characters")
  .max(72, "Password must be 72 characters or fewer");

const passwordSchema = loginPasswordSchema.min(10, "Password must be at least 10 characters")
  .regex(/[a-z]/, "Password must include a lowercase letter")
  .regex(/[A-Z]/, "Password must include an uppercase letter")
  .regex(/[0-9]/, "Password must include a number")
  .regex(/[^A-Za-z0-9]/, "Password must include a special character");

export const signInSchema = z.object({
  email: z.string().trim().email("Enter a valid email address"),
  password: loginPasswordSchema,
});

export const signUpSchema = z.object({
  name: z.string().trim().min(2, "Name must be at least 2 characters").max(80),
  email: z.string().trim().email("Enter a valid email address"),
  phoneCountry: z
    .string()
    .length(2, "Select your country")
    .regex(/^[A-Z]{2}$/, "Invalid country"),
  phoneNumber: z
    .string()
    .trim()
    .min(4, "Phone number is too short")
    .max(15, "Phone number is too long")
    .regex(/^\d+$/, "Digits only"),
  password: passwordSchema,
});

export const forgotPasswordSchema = z.object({
  email: z.string().trim().email("Enter a valid email address"),
});

export const verifyEmailSchema = z.object({
  email: z.string().trim().email("Enter a valid email address"),
  code: z
    .string()
    .trim()
    .length(6, "Enter the 6-digit code from your email")
    .regex(/^\d{6}$/, "Code must be 6 digits"),
});

export const resetPasswordSchema = z
  .object({
    email: z.string().trim().email("Enter a valid email address"),
    code: z
      .string()
      .trim()
      .length(6, "Enter the 6-digit code from your email")
      .regex(/^\d{6}$/, "Code must be 6 digits"),
    password: passwordSchema,
    confirmPassword: z.string(),
  })
  .refine((values) => values.password === values.confirmPassword, {
    message: "Passwords do not match",
    path: ["confirmPassword"],
  });

export type SignInValues = z.infer<typeof signInSchema>;
export type SignUpValues = z.infer<typeof signUpSchema>;
export type ForgotPasswordValues = z.infer<typeof forgotPasswordSchema>;
export type ResetPasswordValues = z.infer<typeof resetPasswordSchema>;
export type VerifyEmailValues = z.infer<typeof verifyEmailSchema>;
