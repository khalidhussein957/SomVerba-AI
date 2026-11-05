import {writeFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';

export function wordAddinManifest(value = 'https://localhost:3000') {
  const url = new URL(value);
  if (url.protocol !== 'https:' || url.username || url.password || url.pathname !== '/' || url.search || url.hash) {
    throw new Error('Use an HTTPS origin only, without credentials, path, query or fragment.');
  }
  const origin = url.origin.replace(/[&<>"']/g, character => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&apos;'}[character]));
  return `<?xml version="1.0" encoding="UTF-8"?>
<OfficeApp xmlns="http://schemas.microsoft.com/office/appforoffice/1.1"
  xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xsi:type="TaskPaneApp">
  <Id>3da9b6b4-16ec-4bb7-a45d-1fb0c1a0b763</Id>
  <Version>1.0.0.0</Version>
  <ProviderName>SomVerba</ProviderName>
  <DefaultLocale>en-US</DefaultLocale>
  <DisplayName DefaultValue="SomVerba for Word"/>
  <Description DefaultValue="Review AI writing suggestions for selected text, then choose whether to apply them."/>
  <IconUrl DefaultValue="${origin}/word-addin/icon-32.png"/>
  <HighResolutionIconUrl DefaultValue="${origin}/word-addin/icon-64.png"/>
  <SupportUrl DefaultValue="${origin}/en/contact"/>
  <AppDomains><AppDomain>${origin}</AppDomain></AppDomains>
  <Hosts><Host Name="Document"/></Hosts>
  <Requirements><Sets DefaultMinVersion="1.1"><Set Name="WordApi" MinVersion="1.1"/></Sets></Requirements>
  <DefaultSettings><SourceLocation DefaultValue="${origin}/en/word/taskpane"/></DefaultSettings>
  <Permissions>ReadWriteDocument</Permissions>
</OfficeApp>
`;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    if (process.argv.length > 4) throw new Error('Usage: node scripts/word-addin-manifest.mjs [https://origin] [output.xml]');
    const output = process.argv[3] ?? 'apps/word-addin/manifest.xml';
    writeFileSync(output, wordAddinManifest(process.argv[2]), 'utf8');
    console.log(`Wrote ${output}`);
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
