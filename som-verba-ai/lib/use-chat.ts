import {useCallback,useEffect,useRef,useState} from 'react'
import {openChat,type ChatMessage} from './api'
import {streamChat} from './chat-stream'

export function useChat(token:string,onExpired:()=>void|Promise<void>) {
  const [conversationId,setConversationId]=useState<string|null>(null)
  const [messages,setMessages]=useState<ChatMessage[]>([])
  const [partial,setPartial]=useState<string|null>(null)
  const [draft,setDraft]=useState('')
  const [error,setError]=useState<string|null>(null)
  const [loading,setLoading]=useState(true)
  const generation=useRef(0)
  const pending=useRef(false)
  const switching=useRef(true)
  const open=useCallback(async(fresh:boolean)=>{
    if(pending.current)return
    const current=++generation.current
    switching.current=true;setLoading(true);setError(null)
    try {
      const chat=await openChat(token,fresh)
      if(current!==generation.current)return
      if(!chat){setConversationId(null);setMessages([]);await onExpired();return}
      setConversationId(chat.conversationId);setMessages(chat.messages)
    } catch {if(current===generation.current)setError("Couldn't load your chat. Check your connection.")}
    finally {if(current===generation.current){switching.current=false;setLoading(false)}}
  },[token,onExpired])
  useEffect(()=>{setConversationId(null);setMessages([]);setPartial(null);setDraft('');pending.current=false;void open(false);return()=>{generation.current++;switching.current=true}},[open])
  const send=async()=>{
    const message=draft.trim()
    if(!message||!conversationId||switching.current||pending.current)return
    const current=generation.current
    pending.current=true;setDraft('');setError(null)
    setMessages(m=>[...m,{role:'user',content:message}]);setPartial('')
    try {
      const reply=await streamChat({token,conversationId,message,onText:text=>{if(current===generation.current)setPartial(text)}})
      if(current===generation.current)setMessages(m=>[...m,{role:'assistant',content:reply}])
    } catch(err){if(current===generation.current)setError(err instanceof Error?err.message:'AI chat failed.')}
    finally {if(current===generation.current){pending.current=false;setPartial(null)}}
  }
  return {conversationId,messages,partial,draft,setDraft,error,loading,open,send}
}
