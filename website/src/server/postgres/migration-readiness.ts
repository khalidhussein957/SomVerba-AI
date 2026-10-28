export function productionConfigurationGaps(env:Record<string,string|undefined>):string[] {
  const gaps:string[]=[];
  for(const key of ["NEON_DATABASE_URL","NEON_AUTH_URL","NEON_AUTH_SECRET","AUTH_RESEND_KEY","NEON_EMAIL_FROM"])
    if(!env[key]?.trim())gaps.push(`Missing ${key}`);
  if(env.NEON_AUTH_SECRET && env.NEON_AUTH_SECRET.length<32)gaps.push("NEON_AUTH_SECRET must contain at least 32 characters");
  if(env.NEON_DATABASE_URL)try {
    const url=new URL(env.NEON_DATABASE_URL);
    if(!["postgres:","postgresql:"].includes(url.protocol))gaps.push("NEON_DATABASE_URL must use PostgreSQL");
    if(!["require","verify-ca","verify-full"].includes(url.searchParams.get("sslmode")??""))gaps.push("Production database TLS must be required");
    if(["localhost","127.0.0.1","[::1]"].includes(url.hostname))gaps.push("Local test database is not a production target");
  }catch{gaps.push("NEON_DATABASE_URL is invalid");}
  if(env.NEON_AUTH_URL)try {
    const url=new URL(env.NEON_AUTH_URL);
    if(url.protocol!=="https:" || ["localhost","127.0.0.1","[::1]"].includes(url.hostname) || url.username || url.password)gaps.push("NEON_AUTH_URL must be a public HTTPS origin without credentials");
  }catch{gaps.push("NEON_AUTH_URL is invalid");}
  for(const provider of ["GOOGLE","GITHUB"])if(Boolean(env[`NEON_${provider}_CLIENT_ID`])!==Boolean(env[`NEON_${provider}_CLIENT_SECRET`]))gaps.push(`Configure both NEON_${provider} OAuth credentials`);
  return gaps;
}
