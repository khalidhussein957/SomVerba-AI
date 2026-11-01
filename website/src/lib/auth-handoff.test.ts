// @vitest-environment jsdom
import {act,createElement,type ReactNode} from 'react';
import {createRoot,type Root} from 'react-dom/client';
import {afterEach,beforeEach,expect,test,vi} from 'vitest';
const state=vi.hoisted(()=>({params:new URLSearchParams(),signIn:vi.fn(),replace:vi.fn(),push:vi.fn()}));
vi.mock('next/navigation',()=>({useRouter:()=>({replace:state.replace,push:state.push}),useSearchParams:()=>state.params}));
vi.mock('next/link',()=>({default:({href,children,...props}:{href:string;children:ReactNode})=>createElement('a',{href,...props},children)}));
vi.mock('./postgres/session',()=>({useAppAuth:()=>({signIn:state.signIn})}));
vi.mock('./postgres/client',()=>({request:async()=>({isAdmin:false})}));
vi.mock('sonner',()=>({toast:{success:vi.fn(),error:vi.fn(),info:vi.fn()}}));
vi.mock('lucide-react',()=>({Eye:()=>null,EyeOff:()=>null,LoaderCircle:()=>null,ArrowLeft:()=>null,CheckCircle2:()=>null,Mail:()=>null}));
// Supply valid values without duplicating validation tests; exercise real forms' submit/social/link wiring.
vi.mock('react-hook-form',()=>({useForm:()=>({register:()=>({}),control:{},formState:{errors:{}},setError:vi.fn(),getValues:()=> 'student@example.test',handleSubmit:(callback:(values:unknown)=>unknown)=>(event:Event)=>{event.preventDefault();return callback({email:'student@example.test',name:'Student',password:'Password-123!',newPassword:'Password-123!',phoneCountry:'SO',phoneNumber:'612345678',code:'123456'});}}),useWatch:()=>'',Controller:()=>null}));
vi.mock('../components/auth/field',()=>({AuthField:({children}:{children:ReactNode})=>createElement('div',{},children),authInputClass:'',PasswordStrength:()=>null}));
vi.mock('../components/ui/button',()=>({Button:({children,...props}:{children:ReactNode})=>createElement('button',props,children)}));
vi.mock('../components/ui/input',()=>({Input:(props:object)=>createElement('input',props)}));
vi.mock('../components/ui/separator',()=>({Separator:()=>null}));
vi.mock('../components/ui/phone-input',()=>({PhoneInput:()=>null}));
import {AuthForm} from '../components/auth/auth-form';
import {VerifyEmailForm} from '../components/auth/verify-email-form';
import {ForgotPasswordForm,ResetPasswordForm} from '../components/auth/password-recovery-form';
import {authAlternateUrl,peekPendingPlan,stashPendingPlan} from './pending-plan';
let root:Root,container:HTMLDivElement;
beforeEach(()=>{vi.useFakeTimers();vi.clearAllMocks();sessionStorage.clear();state.params=new URLSearchParams({plan:'pro',interval:'year'});state.signIn.mockResolvedValue({signingIn:false});vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT',true);container=document.createElement('div');document.body.append(container);root=createRoot(container);});
afterEach(async()=>{await act(async()=>root.unmount());container.remove();vi.restoreAllMocks();vi.useRealTimers();vi.unstubAllGlobals();});
const submit=async()=>{await act(async()=>{container.querySelector('form')!.dispatchEvent(new Event('submit',{bubbles:true,cancelable:true}));});};
function blockStorage(){vi.spyOn(Storage.prototype,'getItem').mockImplementation(()=>{throw Error('blocked')});vi.spyOn(Storage.prototype,'setItem').mockImplementation(()=>{throw Error('blocked')});}
test('actual signup and OTP verification retain yearly review when storage is blocked',async()=>{
 blockStorage();await act(async()=>root.render(createElement(AuthForm,{mode:'sign-up'})));await submit();
 expect(state.signIn).toHaveBeenCalledWith('password',expect.objectContaining({flow:'signUp'}));
 const verification=new URL(state.replace.mock.calls[0][0],'https://app.example');
 expect(verification.pathname).toBe('/auth/verify-email');expect(verification.searchParams.get('redirect')).toBe('/dashboard/subscription?checkout=pro&interval=year');
 state.params=verification.searchParams;await act(async()=>root.render(createElement(VerifyEmailForm)));await submit();
 expect(state.signIn).toHaveBeenLastCalledWith('password',{email:'student@example.test',code:'123456',flow:'email-verification'});
 await act(async()=>vi.advanceTimersByTime(1200));expect(state.replace).toHaveBeenLastCalledWith('/dashboard/subscription?checkout=pro&interval=year');
});
test.each(['Google'])('actual %s login passes the yearly callback with blocked storage',async provider=>{
 blockStorage();await act(async()=>root.render(createElement(AuthForm,{mode:'sign-in'})));
 await act(async()=>Array.from(container.querySelectorAll('button')).find(button=>button.textContent===`Continue with ${provider}`)!.click());
 expect(state.signIn).toHaveBeenCalledWith(provider.toLowerCase(),{redirectTo:'/en/dashboard/subscription?checkout=pro&interval=year'});
});
test('explicit Free choice clears an abandoned paid selection and survives alternate auth navigation',async()=>{
 stashPendingPlan({planKey:'pro',interval:'year'});state.params=new URLSearchParams({plan:'free'});
 const alternate=new URL(authAlternateUrl('/auth/sign-in',state.params),'https://app.example');expect(alternate.searchParams.get('plan')).toBe('free');
 state.params=alternate.searchParams;state.signIn.mockResolvedValue({signingIn:true});
 await act(async()=>root.render(createElement(AuthForm,{mode:'sign-in'})));expect(peekPendingPlan()).toBeNull();await submit();
 expect(state.replace).toHaveBeenLastCalledWith('/dashboard');
});
test('password recovery carries annual intent through both real forms with blocked storage',async()=>{
 blockStorage();await act(async()=>root.render(createElement(AuthForm,{mode:'sign-in'})));
 const forgot=Array.from(container.querySelectorAll('a')).find(link=>link.textContent==='Forgot password?')!;
 state.params=new URL(forgot.href).searchParams;await act(async()=>root.render(createElement(ForgotPasswordForm)));await submit();
 const reset=new URL(state.push.mock.calls[0][0],'https://app.example');expect(reset.pathname).toBe('/auth/reset-password');
 state.params=reset.searchParams;await act(async()=>root.render(createElement(ResetPasswordForm)));await submit();
 expect(state.signIn).toHaveBeenLastCalledWith('password',expect.objectContaining({flow:'reset-verification'}));
 await act(async()=>vi.advanceTimersByTime(1500));expect(state.replace).toHaveBeenLastCalledWith('/dashboard/subscription?checkout=pro&interval=year');
});

test('Google and email attempts cannot run concurrently, and a failed attempt can be retried',async()=>{
 let reject!: (error:Error)=>void;
 state.signIn.mockImplementationOnce(()=>new Promise((_resolve,fail)=>{reject=fail;}));
 await act(async()=>root.render(createElement(AuthForm,{mode:'sign-in'})));
 await act(async()=>Array.from(container.querySelectorAll('button')).find(button=>button.textContent==='Continue with Google')!.click());
 await submit();expect(state.signIn).toHaveBeenCalledTimes(1);
 await act(async()=>reject(Error('Provider unavailable')));
 await submit();expect(state.signIn).toHaveBeenCalledTimes(2);
 expect(state.signIn).toHaveBeenLastCalledWith('password',expect.objectContaining({flow:'signIn'}));
});

test('direct verification URLs retain the annual plan without a delayed redirect',async()=>{
 blockStorage();state.params=new URLSearchParams({plan:'pro',interval:'year',email:'student@example.test'});
 await act(async()=>root.render(createElement(VerifyEmailForm)));await submit();
 expect(state.replace).toHaveBeenLastCalledWith('/dashboard/subscription?checkout=pro&interval=year');
});
