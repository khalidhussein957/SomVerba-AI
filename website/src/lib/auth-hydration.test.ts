// @vitest-environment jsdom
import {act,createElement,type ReactNode} from 'react';
import {renderToString} from 'react-dom/server';
import {hydrateRoot,type Root} from 'react-dom/client';
import {afterEach,beforeEach,expect,test,vi} from 'vitest';
const state=vi.hoisted(()=>({signIn:vi.fn(),push:vi.fn(),replace:vi.fn()}));
vi.mock('next/navigation',()=>({useRouter:()=>({push:state.push,replace:state.replace}),useSearchParams:()=>new URLSearchParams('email=student%40example.test&plan=pro&interval=year')}));
vi.mock('next/link',()=>({default:({href,children}:{href:string;children:ReactNode})=>createElement('a',{href},children)}));
vi.mock('./postgres/session',()=>({useAppAuth:()=>({signIn:state.signIn})}));
vi.mock('sonner',()=>({toast:{success:vi.fn(),error:vi.fn(),info:vi.fn()}}));
vi.mock('lucide-react',()=>({Eye:()=>null,EyeOff:()=>null,LoaderCircle:()=>null,ArrowLeft:()=>null,CheckCircle2:()=>null,Mail:()=>null}));
vi.mock('../components/auth/field',()=>({AuthField:({children}:{children:ReactNode})=>createElement('div',{},children),authInputClass:'',PasswordStrength:()=>null}));
vi.mock('../components/ui/button',()=>({Button:({children,...props}:{children:ReactNode})=>createElement('button',props,children)}));
vi.mock('../components/ui/input',()=>({Input:(props:object)=>createElement('input',props)}));
import {ForgotPasswordForm,ResetPasswordForm} from '../components/auth/password-recovery-form';
import {VerifyEmailForm} from '../components/auth/verify-email-form';
let root:Root|undefined,container:HTMLDivElement;
beforeEach(()=>{vi.clearAllMocks();state.signIn.mockResolvedValue({signingIn:true});vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT',true);container=document.createElement('div');document.body.append(container);});
afterEach(async()=>{if(root)await act(async()=>root!.unmount());root=undefined;container.remove();vi.unstubAllGlobals();});
test.each([
 {name:'forgot',component:ForgotPasswordForm,fields:['email'],flow:'reset'},
 {name:'reset',component:ResetPasswordForm,fields:['email','code','password','confirmPassword'],flow:'reset-verification'},
 {name:'verify',component:VerifyEmailForm,fields:['email','code'],flow:'email-verification'},
])('$name protects real registered fields until hydration, then validates and submits',async({component,fields,flow})=>{
 const element=createElement(component);container.innerHTML=renderToString(element);
 const form=container.querySelector('form')!;
 expect(Array.from(form.querySelectorAll('input')).map(input=>input.name)).toEqual(fields);
 for(const control of container.querySelectorAll('input,button'))expect(control.matches(':disabled')).toBe(true);
 // Even autofilled secrets are not successful controls in a native submission.
 for(const input of form.querySelectorAll('input'))input.value='secret-autofill';
 expect(Array.from(new FormData(form))).toEqual([]);
 const hydrationErrors:unknown[]=[];
 await act(async()=>{root=hydrateRoot(container,element,{onRecoverableError:error=>hydrationErrors.push(error)});});
 expect(hydrationErrors).toEqual([]);
 for(const control of container.querySelectorAll('input,button'))expect(control.matches(':disabled')).toBe(false);
 const values:Record<string,string>={email:'student@example.test',code:'123456',password:'Password-123!',confirmPassword:'Password-123!'};
 const fill=async(name:string,value:string)=>{const input=form.querySelector<HTMLInputElement>(`[name="${name}"]`)!;await act(async()=>{Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value')!.set!.call(input,value);input.dispatchEvent(new Event('input',{bubbles:true}));input.dispatchEvent(new Event('change',{bubbles:true}));});};
 for(const field of fields)await fill(field,'');
 await act(async()=>form.dispatchEvent(new Event('submit',{bubbles:true,cancelable:true})));
 expect(state.signIn).not.toHaveBeenCalled();
 for(const field of fields)await fill(field,values[field]);
 await act(async()=>form.dispatchEvent(new Event('submit',{bubbles:true,cancelable:true})));
 expect(state.signIn).toHaveBeenCalledWith('password',expect.objectContaining({flow,email:values.email,...(fields.includes('code')?{code:values.code}:{}),...(flow==='reset-verification'?{newPassword:values.password}:{})}));
});
