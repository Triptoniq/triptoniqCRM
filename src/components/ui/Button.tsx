import type { ButtonHTMLAttributes } from "react";

type ButtonVariant = "primary" | "gold" | "ghost" | "danger" | "ghost-danger";

const VARIANT_CLASSES: Record<ButtonVariant, string> = {
  primary: "bg-tt-navy text-white",
  gold: "bg-tt-gold text-tt-navy", // primary CTA — one per record view
  ghost: "bg-white text-tt-navy border border-tt-line",
  danger: "bg-tt-red text-white",
  "ghost-danger": "bg-white text-tt-red border border-tt-line",
};

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: "md" | "sm";
}

export function Button({
  variant = "primary",
  size = "md",
  className = "",
  ...props
}: ButtonProps) {
  return (
    <button
      className={`cursor-pointer rounded-tt-sm font-ui font-semibold hover:brightness-108 disabled:cursor-not-allowed disabled:opacity-50 disabled:brightness-100 ${
        size === "sm" ? "px-2.5 py-[5px] text-tt-sm" : "px-4 py-[9px] text-tt-md"
      } ${VARIANT_CLASSES[variant]} ${className}`}
      {...props}
    />
  );
}
