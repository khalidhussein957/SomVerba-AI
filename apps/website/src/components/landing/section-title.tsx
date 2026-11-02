import { cn } from "@/lib/utils";

type SectionTitleProps = {
  eyebrow: string;
  title: React.ReactNode;
  description?: string;
  centered?: boolean;
  inverse?: boolean;
  className?: string;
};

export function SectionTitle({
  eyebrow,
  title,
  description,
  centered = false,
  inverse = false,
  className,
}: SectionTitleProps) {
return (
    <div
      className={cn(
        centered ? "mx-auto max-w-2xl text-center" : "max-w-xl",
        className,
      )}
    >
      {eyebrow&&<p className="text-xs font-semibold uppercase tracking-[0.2em] text-primary">
        {eyebrow}
      </p>}
      <h2
        className={cn(
          "mt-4 text-4xl font-semibold leading-[1.08] tracking-tight sm:text-5xl",
          inverse ? "text-background" : "text-foreground",
        )}
      >
        {title}
      </h2>
      {description && (
        <p
          className={cn(
            "mt-5 text-base leading-7",
            inverse ? "text-background/70" : "text-muted-foreground",
          )}
        >
          {description}
        </p>
      )}
    </div>
  );
}
