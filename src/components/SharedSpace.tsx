'use client'

import { useState, useEffect, useRef } from 'react'
import { createBrowserClient } from '@/lib/supabase-browser'
import type { Task } from '@/types'

interface Space {
  id         : string
  creator_id : string
  name       : string
  type       : 'tasks' | 'cart'
  invite_code: string
  created_at : string
}

interface CartItem {
  id        : string
  cart_id   : string
  added_by  : string | null
  title     : string
  quantity  : string
  done      : boolean
  created_at: string
}

// Cast DB row (type: string) to Space (type: 'tasks' | 'cart')
function toSpace(row: any): Space {
  return { ...row, type: row.type === 'cart' ? 'cart' : 'tasks' } as Space
}

interface SharedSpaceProps {
  userId  : string
  tasks   : Task[]           // main task list — for showing shared tasks inline
  onUpdate: (id: string, updates: Partial<Task>) => void
}

const primaryBtn: React.CSSProperties = {
  fontFamily:'var(--mono)',fontSize:11,background:'var(--text)',color:'var(--bg)',
  border:'none',borderRadius:3,padding:'7px 12px',cursor:'pointer',flexShrink:0,letterSpacing:'0.04em',
}
const ghostBtn: React.CSSProperties = {
  fontFamily:'var(--mono)',fontSize:11,color:'var(--muted)',background:'none',
  border:'1px solid var(--border)',borderRadius:3,padding:'5px 10px',cursor:'pointer',letterSpacing:'0.04em',
}

export default function SharedSpace({ userId, tasks, onUpdate }: SharedSpaceProps) {
  const supabase   = createBrowserClient()
  const channelRef = useRef<ReturnType<typeof supabase.channel> | null>(null)

  const [spaces,     setSpaces]     = useState<Space[]>([])
  const [active,     setActive]     = useState<Space | null>(null)
  const [cartItems,  setCartItems]  = useState<CartItem[]>([])
  const [spaceType,  setSpaceType]  = useState<'tasks' | 'cart'>('tasks')
  const [view,       setView]       = useState<'list' | 'space' | 'create' | 'join'>('list')
  const [newName,    setNewName]    = useState('')
  const [newItem,    setNewItem]    = useState('')
  const [newQty,     setNewQty]     = useState('1')
  const [newTaskTitle, setNewTaskTitle] = useState('')
  const [joinCode,   setJoinCode]   = useState('')
  const [joinErr,    setJoinErr]    = useState('')
  const [copied,     setCopied]     = useState(false)
  const [creating,   setCreating]   = useState(false)
  const [renaming,   setRenaming]   = useState(false)
  const [renameVal,  setRenameVal]  = useState('')
  const [loading,    setLoading]    = useState(true)
  const [notifPrefs, setNotifPrefs] = useState({ notify_on_add: true, notify_on_assign: true, notify_on_deadline: true })

  useEffect(() => { loadSpaces() }, [userId])

  async function loadSpaces() {
    setLoading(true)
    const { data: owned } = await supabase
      .from('shared_spaces').select('*').eq('creator_id', userId).order('created_at', { ascending: false })

    const { data: memberships } = await supabase
      .from('shared_space_members').select('space_id').eq('user_id', userId)

    let joined: Space[] = []
    if (memberships?.length) {
      const ids = memberships.map(m => m.space_id)
      const { data } = await supabase.from('shared_spaces').select('*').in('id', ids)
      joined = (data ?? []).filter(j => !owned?.find(o => o.id === j.id)).map(toSpace)
    }

    setSpaces([...(owned ?? []).map(toSpace), ...joined])
    setLoading(false)
  }

  async function openSpace(space: Space) {
    if (channelRef.current) { supabase.removeChannel(channelRef.current); channelRef.current = null }
    setActive(space)
    setView('space')

    // Load notif prefs for this space
    const { data: prefs } = await supabase
      .from('shared_space_notifications')
      .select('*')
      .eq('space_id', space.id)
      .eq('user_id', userId)
      .maybeSingle()
    if (prefs) setNotifPrefs(prefs)

    if (space.type === 'cart') {
      const { data } = await supabase
        .from('cart_items').select('*').eq('cart_id', space.id).order('created_at', { ascending: true })
      setCartItems(data ?? [])

      const ch = supabase.channel(`cart-${space.id}`)
        .on('postgres_changes', { event: '*', schema: 'public', table: 'cart_items', filter: `cart_id=eq.${space.id}` },
          p => {
            if (p.eventType === 'INSERT') setCartItems(prev => prev.find(i => i.id === p.new.id) ? prev : [...prev, p.new as CartItem])
            if (p.eventType === 'UPDATE') setCartItems(prev => prev.map(i => i.id === p.new.id ? p.new as CartItem : i))
            if (p.eventType === 'DELETE') setCartItems(prev => prev.filter(i => i.id !== p.old.id))
          }
        ).subscribe()
      channelRef.current = ch
    }
  }

  useEffect(() => { return () => { if (channelRef.current) supabase.removeChannel(channelRef.current) } }, [])

  const inviteLink = active
    ? `${process.env.NEXT_PUBLIC_APP_URL ?? window.location.origin}/join/${active.invite_code}`
    : ''

  async function copyInviteLink() {
    if (!active) return
    await navigator.clipboard.writeText(inviteLink)
    setCopied(true)
    setTimeout(() => setCopied(false), 2500)
  }

  async function createSpace() {
    if (!newName.trim()) return
    setCreating(true)
    const { data, error } = await supabase
      .from('shared_spaces')
      .insert({ creator_id: userId, name: newName.trim(), type: spaceType })
      .select().single()
    setCreating(false)
    if (!error && data) {
      // Creator is also a member with role 'owner'
      await supabase.from('shared_space_members').insert({ space_id: data.id, user_id: userId, role: 'owner' })
      // Default notif prefs
      await supabase.from('shared_space_notifications').insert({ space_id: data.id, user_id: userId })
      setSpaces(prev => [toSpace(data), ...prev])
      setNewName('')
      setView('list')
      openSpace(toSpace(data))
    }
  }

  async function joinSpace() {
    setJoinErr('')
    if (!joinCode.trim()) return

    // Support both full link and bare code
    const code = joinCode.trim().split('/').pop()?.toLowerCase() ?? ''

    const { data: space } = await supabase
      .from('shared_spaces').select('*').eq('invite_code', code).maybeSingle()

    if (!space) { setJoinErr('// invalid link or code'); return }
    if (space.creator_id === userId) { setJoinErr('// your own space'); return }
    if (spaces.find(s => s.id === space.id)) { setJoinErr('// already joined'); return }

    await supabase.from('shared_space_members').upsert({ space_id: space.id, user_id: userId, role: 'member' })
    await supabase.from('shared_space_notifications').upsert({ space_id: space.id, user_id: userId }, { onConflict: 'space_id,user_id' })
    setSpaces(prev => [...prev, toSpace(space)])
    setJoinCode('')
    openSpace(toSpace(space))
  }

  async function saveNotifPrefs(update: Partial<typeof notifPrefs>) {
    const updated = { ...notifPrefs, ...update }
    setNotifPrefs(updated)
    if (!active) return
    await supabase.from('shared_space_notifications')
      .upsert({ space_id: active.id, user_id: userId, ...updated }, { onConflict: 'space_id,user_id' })
  }

  async function saveRename() {
    if (!renameVal.trim() || !active) return
    const updated = { ...active, name: renameVal.trim() }
    setActive(updated)
    setSpaces(prev => prev.map(s => s.id === active.id ? updated : s))
    setRenaming(false)
    await supabase.from('shared_spaces').update({ name: renameVal.trim() }).eq('id', active.id)
  }

  // ── Cart operations (optimistic) ─────────────────────────────────────────────
  async function addCartItem() {
    if (!newItem.trim() || !active) return
    const tempId = crypto.randomUUID()
    const temp: CartItem = { id: tempId, cart_id: active.id, added_by: userId, title: newItem.trim(), quantity: newQty, done: false, created_at: new Date().toISOString() }
    setCartItems(prev => [...prev, temp])
    setNewItem(''); setNewQty('1')
    const { data } = await supabase.from('cart_items').insert({ cart_id: active.id, added_by: userId, title: temp.title, quantity: temp.quantity }).select().single()
    if (data) setCartItems(prev => prev.map(i => i.id === tempId ? data : i))
    else setCartItems(prev => prev.filter(i => i.id !== tempId))
  }

  async function toggleCartItem(item: CartItem) {
    setCartItems(prev => prev.map(i => i.id === item.id ? { ...i, done: !i.done } : i))
    const { error } = await supabase.from('cart_items').update({ done: !item.done }).eq('id', item.id)
    if (error) setCartItems(prev => prev.map(i => i.id === item.id ? { ...i, done: item.done } : i))
  }

  async function deleteCartItem(id: string) {
    const snap = cartItems.find(i => i.id === id)
    setCartItems(prev => prev.filter(i => i.id !== id))
    const { error } = await supabase.from('cart_items').delete().eq('id', id)
    if (error && snap) setCartItems(prev => [...prev, snap].sort((a,b) => a.created_at.localeCompare(b.created_at)))
  }

  // ── Task operations for shared task spaces ────────────────────────────────
  // Shared tasks are regular tasks with space_id set
  // They appear in the main task list with a shared indicator
  const sharedTasks = active?.type === 'tasks'
    ? tasks.filter(t => t.space_id === active?.id)
    : []

  async function addSharedTask() {
    if (!newTaskTitle.trim() || !active) return
    // This goes through the normal task creation flow in page.tsx
    // For now show a note — wire to onAdd in parent
    setNewTaskTitle('')
  }

  const isOwner = active?.creator_id === userId
  const pendingCart = cartItems.filter(i => !i.done)
  const doneCart    = cartItems.filter(i => i.done)

  // ── LIST VIEW ─────────────────────────────────────────────────────────────
  if (view === 'list') {
    return (
      <div className="body scrollbar">
        <div style={{ display:'flex', justifyContent:'space-between', alignItems:'center', padding:'20px 0 16px', borderBottom:'1px solid var(--border)', marginBottom:16 }}>
          <span style={{ fontFamily:'var(--mono)', fontSize:11, color:'var(--muted)', letterSpacing:'0.06em' }}>
            // {spaces.length} space{spaces.length !== 1 ? 's' : ''}
          </span>
          <div style={{ display:'flex', gap:8 }}>
            <button onClick={() => setView('join')} style={ghostBtn}>join</button>
            <button onClick={() => setView('create')} style={primaryBtn}>+ new</button>
          </div>
        </div>

        {loading ? <div className="empty">loading...</div>
          : spaces.length === 0 ? <div className="empty">// no shared spaces yet</div>
          : spaces.map(space => (
            <div key={space.id} className="task-row" style={{ cursor:'pointer' }} onClick={() => openSpace(toSpace(space))}>
              <div className="task-main">
                <div className="task-text">{space.name}</div>
                <div className="task-meta">
                  <span className="meta-tag">{space.type}</span>
                  <span className="meta-tag">·</span>
                  <span className="meta-tag">{space.creator_id === userId ? 'yours' : 'shared with you'}</span>
                </div>
              </div>
              <span style={{ fontFamily:'var(--mono)', fontSize:14, color:'var(--muted)' }}>›</span>
            </div>
          ))
        }
      </div>
    )
  }

  // ── CREATE VIEW ───────────────────────────────────────────────────────────
  if (view === 'create') {
    return (
      <div className="body scrollbar">
        <div style={{ padding:'20px 0 16px' }}>
          <button onClick={() => setView('list')} style={ghostBtn}>← back</button>
        </div>
        <div className="section-label">new shared space</div>

        <div className="form-block" style={{ marginTop:16 }}>
          <div className="form-label">type</div>
          <div className="chip-row">
            {(['tasks', 'cart'] as const).map(t => (
              <button key={t} className={`chip${spaceType === t ? ' selected' : ''}`} onClick={() => setSpaceType(t)}>
                {t === 'tasks' ? '○ tasks' : '⊡ shopping'}
              </button>
            ))}
          </div>
        </div>

        <div className="form-block" style={{ marginTop:16 }}>
          <div className="form-label">name</div>
          <input className="form-input" placeholder={spaceType === 'tasks' ? 'team tasks...' : 'grocery list...'}
            value={newName} onChange={e => setNewName(e.target.value)} onKeyDown={e => e.key === 'Enter' && createSpace()} autoFocus />
        </div>

        <div style={{ padding:'20px 24px 0', display:'flex', gap:10 }}>
          <button onClick={createSpace} disabled={creating} style={{ ...primaryBtn, flex:1, justifyContent:'center', display:'flex' }}>
            {creating ? '...' : 'create'}
          </button>
          <button onClick={() => setView('list')} style={{ ...ghostBtn, flex:1, justifyContent:'center', display:'flex' }}>
            cancel
          </button>
        </div>
      </div>
    )
  }

  // ── JOIN VIEW ─────────────────────────────────────────────────────────────
  if (view === 'join') {
    return (
      <div className="body scrollbar">
        <div style={{ padding:'20px 0 8px' }}>
          <button onClick={() => setView('list')} style={ghostBtn}>← back</button>
        </div>
        <div className="section-label">join a shared space</div>
        <div style={{ fontFamily:'var(--mono)', fontSize:11, color:'var(--muted)', marginBottom:16, lineHeight:1.7 }}>
          // paste the invite link or code sent to you
        </div>
        <input className="form-input" placeholder="paste invite link or code..."
          value={joinCode} onChange={e => { setJoinCode(e.target.value); setJoinErr('') }}
          onKeyDown={e => e.key === 'Enter' && joinSpace()} autoFocus />
        {joinErr && <div style={{ fontFamily:'var(--mono)', fontSize:11, color:'#c0392b', marginTop:8 }}>{joinErr}</div>}
        <button onClick={joinSpace} style={{ ...primaryBtn, marginTop:16, width:'100%', justifyContent:'center', display:'flex' }}>
          join
        </button>
      </div>
    )
  }

  // ── SPACE VIEW ────────────────────────────────────────────────────────────
  return (
    <div className="body scrollbar">
      {/* Header */}
      <div style={{ display:'flex', justifyContent:'space-between', alignItems:'center', padding:'20px 0 12px', borderBottom:'1px solid var(--border)', marginBottom:12 }}>
        <div style={{ display:'flex', alignItems:'center', gap:10, flex:1, minWidth:0 }}>
          <button onClick={() => { setView('list'); setRenaming(false) }} style={ghostBtn}>←</button>
          {renaming ? (
            <div style={{ display:'flex', gap:6, flex:1 }}>
              <input className="form-input" style={{ marginBottom:0, flex:1, fontSize:13 }}
                value={renameVal} onChange={e => setRenameVal(e.target.value)}
                onKeyDown={e => { if (e.key==='Enter') saveRename(); if (e.key==='Escape') setRenaming(false) }} autoFocus />
              <button onClick={saveRename} style={primaryBtn}>save</button>
              <button onClick={() => setRenaming(false)} style={ghostBtn}>✕</button>
            </div>
          ) : (
            <span style={{ fontFamily:'var(--mono)', fontSize:13, fontWeight:600, color:'var(--text)',
              cursor: isOwner ? 'pointer' : 'default', overflow:'hidden', textOverflow:'ellipsis', whiteSpace:'nowrap' }}
              onClick={() => { if (!isOwner) return; setRenameVal(active?.name ?? ''); setRenaming(true) }}>
              {active?.name}
              {isOwner && <span style={{ color:'var(--faint)', marginLeft:6, fontSize:10 }}>✎</span>}
            </span>
          )}
        </div>
        {!renaming && (
          <button onClick={copyInviteLink} style={{ ...ghostBtn, flexShrink:0, marginLeft:8, fontSize:10 }}>
            {copied ? 'link copied ✓' : 'copy invite link'}
          </button>
        )}
      </div>

      {/* Notification preferences */}
      <div style={{ marginBottom:16, padding:'10px 0', borderBottom:'1px solid var(--border)' }}>
        <div style={{ fontFamily:'var(--mono)', fontSize:10, color:'var(--faint)', letterSpacing:'0.1em', marginBottom:8 }}>
          notify me when
        </div>
        <div style={{ display:'flex', gap:6, flexWrap:'wrap' }}>
          {[
            { key:'notify_on_add',      label:'item added'  },
            { key:'notify_on_assign',   label:'task assigned'},
            { key:'notify_on_deadline', label:'deadline set' },
          ].map(({ key, label }) => (
            <button key={key}
              className={`chip${notifPrefs[key as keyof typeof notifPrefs] ? ' selected' : ''}`}
              onClick={() => saveNotifPrefs({ [key]: !notifPrefs[key as keyof typeof notifPrefs] })}>
              {label}
            </button>
          ))}
        </div>
      </div>

      {/* ── CART CONTENT ── */}
      {active?.type === 'cart' && (
        <>
          <div style={{ display:'flex', gap:8, marginBottom:16 }}>
            <input className="form-input" style={{ marginBottom:0, flex:1 }} placeholder="add item..."
              value={newItem} onChange={e => setNewItem(e.target.value)}
              onKeyDown={e => { if (e.key==='Enter') { e.stopPropagation(); addCartItem() } }} />
            <input className="form-input" style={{ marginBottom:0, width:44, textAlign:'center', padding:'6px 4px' }}
              placeholder="qty" value={newQty} onChange={e => setNewQty(e.target.value)} />
            <button onClick={addCartItem} style={primaryBtn}>add</button>
          </div>

          {pendingCart.length === 0 && doneCart.length === 0 && <div className="empty">// add your first item</div>}

          {pendingCart.map(item => (
            <div key={item.id} style={{ display:'flex', alignItems:'center', gap:10, padding:'9px 0', borderBottom:'1px solid var(--border)' }}>
              <button onClick={() => toggleCartItem(item)} style={{ width:14, height:14, minWidth:14, border:`1px solid ${item.done?'var(--text)':'var(--faint)'}`, borderRadius:2, background:item.done?'var(--text)':'transparent', cursor:'pointer', flexShrink:0, padding:0, display:'flex', alignItems:'center', justifyContent:'center' }}>
                {item.done && <div style={{ width:6, height:3, borderLeft:'1.5px solid var(--bg)', borderBottom:'1.5px solid var(--bg)', transform:'translateY(-1px) rotate(-45deg)' }} />}
              </button>
              <span style={{ fontFamily:'var(--mono)', fontSize:13, color:'var(--text)', flex:1 }}>{item.title}</span>
              {item.quantity !== '1' && <span style={{ fontFamily:'var(--mono)', fontSize:10, color:'var(--muted)' }}>×{item.quantity}</span>}
              <button onClick={() => deleteCartItem(item.id)} style={{ fontFamily:'var(--mono)', fontSize:14, color:'var(--muted)', background:'none', border:'none', cursor:'pointer', padding:'0 2px' }}>×</button>
            </div>
          ))}

          {doneCart.length > 0 && (
            <>
              <div className="section-label" style={{ marginTop:16 }}>in basket ({doneCart.length})</div>
              {doneCart.map(item => (
                <div key={item.id} style={{ display:'flex', alignItems:'center', gap:10, padding:'9px 0', borderBottom:'1px solid var(--border)', opacity:0.4 }}>
                  <button onClick={() => toggleCartItem(item)} style={{ width:14, height:14, minWidth:14, border:'1px solid var(--text)', borderRadius:2, background:'var(--text)', cursor:'pointer', flexShrink:0, padding:0, display:'flex', alignItems:'center', justifyContent:'center' }}>
                    <div style={{ width:6, height:3, borderLeft:'1.5px solid var(--bg)', borderBottom:'1.5px solid var(--bg)', transform:'translateY(-1px) rotate(-45deg)' }} />
                  </button>
                  <span style={{ fontFamily:'var(--mono)', fontSize:13, color:'var(--text)', flex:1, textDecoration:'line-through' }}>{item.title}</span>
                  <button onClick={() => deleteCartItem(item.id)} style={{ fontFamily:'var(--mono)', fontSize:14, color:'var(--muted)', background:'none', border:'none', cursor:'pointer', padding:'0 2px' }}>×</button>
                </div>
              ))}
              {isOwner && (
                <button onClick={async () => { for (const i of doneCart) await deleteCartItem(i.id) }}
                  style={{ ...ghostBtn, marginTop:12, fontSize:11, color:'#c0392b', borderColor:'#f0c0bc' }}>
                  // clear {doneCart.length} collected
                </button>
              )}
            </>
          )}
        </>
      )}

      {/* ── TASKS CONTENT ── */}
      {active?.type === 'tasks' && (
        <>
          <div style={{ fontFamily:'var(--mono)', fontSize:11, color:'var(--muted)', marginBottom:16, lineHeight:1.7 }}>
            // shared tasks appear in your main pending/done tabs with a shared marker
            <br />// use the + button to add tasks and assign to this space
          </div>
          {sharedTasks.length === 0
            ? <div className="empty">// no shared tasks yet</div>
            : sharedTasks.map(task => (
              <div key={task.id} style={{ display:'flex', alignItems:'flex-start', gap:10, padding:'10px 0', borderBottom:'1px solid var(--border)' }}>
                <button onClick={() => onUpdate(task.id, { done: !task.done })}
                  style={{ width:14, height:14, minWidth:14, border:`1px solid ${task.done?'var(--text)':'var(--faint)'}`, borderRadius:2, background:task.done?'var(--text)':'transparent', cursor:'pointer', flexShrink:0, marginTop:2, padding:0, display:'flex', alignItems:'center', justifyContent:'center' }}>
                  {task.done && <div style={{ width:6, height:3, borderLeft:'1.5px solid var(--bg)', borderBottom:'1.5px solid var(--bg)', transform:'translateY(-1px) rotate(-45deg)' }} />}
                </button>
                <div style={{ flex:1 }}>
                  <div style={{ fontFamily:'var(--mono)', fontSize:13, color:'var(--text)', textDecoration:task.done?'line-through':'none' }}>{task.title}</div>
                  <div style={{ fontFamily:'var(--mono)', fontSize:10, color:'var(--muted)', marginTop:3 }}>
                    {task.priority} · {task.category}
                  </div>
                </div>
              </div>
            ))
          }
        </>
      )}
    </div>
  )
}