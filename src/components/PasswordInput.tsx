import { Eye, EyeOff, type LucideIcon } from "lucide-react";
import { forwardRef, useState } from "react";
import { Input } from "@/components/ui/input";

/**
 * Password field with a show/hide toggle styled for the glass auth forms.
 * Forwards refs so parent components can focus it programmatically.
 */
type PasswordInputProps = Omit<React.ComponentProps<typeof Input>, "type"> & {
  leadingIcon?: LucideIcon;
};

export const PasswordInput = forwardRef<HTMLInputElement, PasswordInputProps>(
  ({ className, leadingIcon: Leading, ...props }, ref) => {
    const [visible, setVisible] = useState(false);

    return (
      <div className="relative">
        {Leading && (
          <Leading className="absolute left-3.5 top-3 h-4 w-4 text-muted-foreground pointer-events-none" />
        )}
        <Input
          ref={ref}
          type={visible ? "text" : "password"}
          className={`${Leading ? "pl-10 " : "pl-10 "}pr-11 ${className ?? ""}`}
          {...props}
        />
        <button
          type="button"
          tabIndex={-1}
          aria-label={visible ? "Hide password" : "Show password"}
          onClick={() => setVisible((v) => !v)}
          className="absolute right-3 top-1/2 -translate-y-1/2 flex h-7 w-7 items-center justify-center rounded-lg text-muted-foreground hover:text-foreground hover:bg-black/5 dark:hover:bg-white/10 active:scale-90 transition-all"
        >
          {visible ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
        </button>
      </div>
    );
  },
);

PasswordInput.displayName = "PasswordInput";
