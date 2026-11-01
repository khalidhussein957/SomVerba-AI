import { postgresAuth } from './auth';
import { ApiError } from './db';

export async function requireSession(request:Request) {
  const session=await postgresAuth().api.getSession({headers:request.headers});
  if(!session?.user.emailVerified)throw new ApiError(401,'Sign in with a verified account');
  return session;
}
