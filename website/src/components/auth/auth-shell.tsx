import {useUiText} from "@/i18n/use-ui-text";
import {LanguageSwitcher} from "@/i18n/language-switcher";
import Image from "next/image";
import {Link} from "@/i18n/navigation";
import {AuthAlternateLink} from "./auth-alternate-link";
import styles from "./auth-shell.module.css";

type AuthShellProps = {
  children: React.ReactNode;
  title: string;
  description?: string;
  alternateText: string;
  alternateLabel: string;
  alternateHref: string;
};

export function AuthShell({children, title, description, alternateText, alternateLabel, alternateHref}: AuthShellProps) {
  const ui = useUiText();
  return <main className={styles.shell}>
    <header className={styles.header}>
      <Link href="/" className={styles.brand}>
        <Image src="/logo.png" alt="" width={36} height={36}/>
        <span>{ui("SomVerba AI")}</span>
      </Link>
      <LanguageSwitcher/>
    </header>
    <section className={styles.content} aria-labelledby="auth-title">
      <div className={styles.form}>
        <h1 id="auth-title">{title}</h1>
        {description && <p className={styles.description}>{description}</p>}
        {children}
        <p className={styles.alternate}>{alternateText}{" "}<AuthAlternateLink href={alternateHref}>{alternateLabel}</AuthAlternateLink></p>
      </div>
    </section>
  </main>;
}
