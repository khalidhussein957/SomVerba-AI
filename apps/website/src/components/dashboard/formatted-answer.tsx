import Markdown from "react-markdown";

// AI output is untrusted: no HTML, remote images, or executable URL schemes.
export function answerUrl(value: string) {
  try {
    const url = new URL(value);
    return ["http:", "https:"].includes(url.protocol) && !url.username && !url.password ? url.href : "";
  } catch { return ""; }
}

export function FormattedAnswer({content}: {content: string}) {
  return <Markdown skipHtml disallowedElements={["img"]} urlTransform={answerUrl} components={{
    a: ({href, children}) => href ? <a href={href} target="_blank" rel="noopener noreferrer">{children}</a> : <span>{children}</span>,
    h1: ({children}) => <h3>{children}</h3>,
    h2: ({children}) => <h3>{children}</h3>,
  }}>{content}</Markdown>;
}
