'use client'
 
import { useEffect, useState } from 'react'
import { useParams, useRouter } from 'next/navigation'
import { createBrowserClient } from '@/lib/supabase-browser'
 
export default function JoinPage() {
  const supabase    = createBrowserClient()
  const params      = useParams()
  const router      = useRouter()
  const code        = params?.code as string
  const [status, setStatus] = useState<'checking' | 'joining' | 'done' | 'error'>('checking')
  const [msg,    setMsg]    = useState('')
 
  useEffect(() => {
    if (!code) { router.replace('/'); return }
    handleJoin()
  }, [code])
 
  async function handleJoin() {
    setStatus('checking')
 
    // Check auth
    const { data: { session } } = await supabase.auth.getSession()
    if (!session) {
      // Store code in localStorage, redirect to auth, come back after login
      localStorage.setItem('pending-join-code', code)
      router.replace('/?join=' + code)
      return
    }
 
    setStatus('joining')
    const userId = session.user.id
 
    // Find space
    const { data: space } = await supabase
      .from('shared_spaces').select('*').eq('invite_code', code).maybeSingle()
 
    if (!space) { setStatus('error'); setMsg('// invalid invite link'); return }
    if (space.creator_id === userId) { setMsg('// your own space'); router.replace('/'); return }
 
    // Join
    await supabase.from('shared_space_members').upsert(
      { space_id: space.id, user_id: userId, role: 'member' },
      { onConflict: 'space_id,user_id' }
    )
    await supabase.from('shared_space_notifications').upsert(
      { space_id: space.id, user_id: userId },
      { onConflict: 'space_id,user_id' }
    )
 
    setStatus('done')
    setMsg(`joined "${space.name}"`)
    setTimeout(() => router.replace('/'), 1500)
  }
 
  return (
    <div style={{ display:'flex', flexDirection:'column', alignItems:'center', justifyContent:'center', height:'100dvh', fontFamily:'var(--mono)', gap:16 }}>
      <div style={{ fontSize:18, fontWeight:600, color:'var(--text)', letterSpacing:'0.08em' }}>
        task<span style={{ color:'var(--muted)' }}>flow</span>
      </div>
      <div style={{ fontSize:12, color:'var(--muted)' }}>
        {status === 'checking' ? '// checking invite...'
          : status === 'joining' ? '// joining space...'
          : status === 'done'    ? `// ${msg} — redirecting`
          : `// error: ${msg}`}
      </div>
    </div>
  )
}