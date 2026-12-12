import ArticleCoverField from '../components/ArticleCoverField';
import { uploadImage, prepareImageData } from '../services/imageUpload';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { ArrowLeft, Save, Send, FileText, Loader2 } from 'lucide-react';
import { useCreateDraft, useDraft, usePublishDraft, useUpdateDraft } from '../hooks/useBlogApi';
import MarkdownEditor from '../components/MarkdownEditor';
import AIWritingAssistant from '../components/AIWritingAssistant';
import { useSocket } from '../context/SocketContext';
import apiClient from '../api/client';
import { toast } from 'react-toastify';
import { useAuth } from '../context/AuthContext';

const DraftEditor = () => {
  const { id } = useParams();
  const navigate = useNavigate();
  const { socket, isConnected } = useSocket();
  const { user } = useAuth();
  const isEditing = Boolean(id);
  const { data: draft, isLoading, isError, refetch: retryDraft } = useDraft(id, isEditing);
  const createDraft = useCreateDraft();
  const updateDraft = useUpdateDraft();
  const publishDraft = usePublishDraft();
  const [title, setTitle] = useState('');
  const [content, setContent] = useState('');
  const [excerpt, setExcerpt] = useState('');
  const [coverImage, setCoverImage] = useState('');
  const [coverFile,setCoverFile]=useState(null);
  const [coverDirty,setCoverDirty]=useState(false);
  const [coverUploading,setCoverUploading]=useState(false);
  const explicitSave=useRef(false);
  const [inlineUploading,setInlineUploading]=useState(false);
  const imageUploading=coverUploading||inlineUploading;
  const [tagsInput, setTagsInput] = useState('');
  const [loaded, setLoaded] = useState(false);
  const [revision, setRevision] = useState(0);
  const busy = coverUploading || createDraft.isPending || updateDraft.isPending || publishDraft.isPending;
  const isDraftOwner = !isEditing || Boolean(draft?.author && user?._id === String(draft.author._id || draft.author));
  const autosaveTimer = useRef(null);
  const lastSaved = useRef('');
  const applyingRemoteChange = useRef(false);
  const [collaboratorUsername, setCollaboratorUsername] = useState('');
  const [collaborationStatus, setCollaborationStatus] = useState('');
  const [autosaveStatus, setAutosaveStatus] = useState('Private draft');
  const [saveError, setSaveError] = useState('');
  const [isInviting, setIsInviting] = useState(false);

  useEffect(() => {
    if (draft && !loaded) {
      setTitle(draft.title || '');
      setContent(draft.content || '');
      setExcerpt(draft.excerpt || '');
      setCoverImage(draft.coverImage || '');
      setTagsInput((draft.tags || []).join(', '));
      setRevision(draft.revision || 0);
      lastSaved.current = JSON.stringify({ title: draft.title || '', content: draft.content || '', excerpt: draft.excerpt || '', coverImage: draft.coverImage || '', tags: draft.tags || [] });
      setLoaded(true);
    }
  }, [draft, loaded]);


  useEffect(() => {
    if (!id || !socket || !isConnected) return undefined;
    socket.emit('join_draft', id, (result) => {
      setCollaborationStatus(result?.ok ? 'Live collaboration connected' : (result?.message || 'Collaboration unavailable'));
    });
    const handleRemoteChange = (update) => {
      if (update?.draftId !== id || typeof update.content !== 'string') return;
      applyingRemoteChange.current = true;
      setContent(update.content);
      setCollaborationStatus('A collaborator is editing this draft');
    };
    socket.on('draft_remote_change', handleRemoteChange);
    return () => {
      socket.emit('leave_draft', id);
      socket.off('draft_remote_change', handleRemoteChange);
    };
  }, [id, socket, isConnected]);

  useEffect(() => {
    if (!id || !socket || !loaded || !isConnected) return;
    if (applyingRemoteChange.current) {
      applyingRemoteChange.current = false;
      return;
    }
    socket.emit('draft_change', { draftId: id, content });
  }, [id, socket, loaded, isConnected, content]);

  const inviteCollaborator = async () => {
    if (!id || !collaboratorUsername.trim()) return;
    setIsInviting(true);
    try {
      await apiClient.post('/drafts/' + id + '/collaborators', { username: collaboratorUsername.trim() });
      setCollaboratorUsername('');
      toast.success('Collaborator added');
    } catch (error) {
      toast.error(error.response?.data?.message || error.message || 'Could not add collaborator');
    } finally {
      setIsInviting(false);
    }
  };

  const payload = () => ({
    title,
    content,
    excerpt,
    coverImage,
    tags: tagsInput.split(',').map((tag) => tag.trim()).filter(Boolean),
  });

  const save = async () => {
    const current=payload();
    if(coverFile) current.coverDataUrl=await prepareImageData(coverFile);
    if (isEditing) {
      const result = await updateDraft.mutateAsync({ id, ...current, revision });
      setRevision(result.data?.revision ?? revision + 1);
      setCoverImage(result.data?.coverImage||'');setCoverFile(null);setCoverDirty(false);
      return result.data;
    }
    const result = await createDraft.mutateAsync(current);
    setCoverImage(result.data?.coverImage||'');setCoverFile(null);setCoverDirty(false);
    return result.data;
  };

  const handleSave = async () => {
    if (imageUploading||busy||explicitSave.current) return;
    explicitSave.current=true;setCoverUploading(true);clearTimeout(autosaveTimer.current);
    setSaveError('');
    try {
      const saved = await save();
      lastSaved.current = JSON.stringify({...payload(),coverImage:saved?.coverImage||''});
      setAutosaveStatus('Saved to your account');
      if (!isEditing && saved?._id) navigate('/drafts/' + saved._id + '/edit', { replace: true });
    } catch (error) {
      const message = error.response?.data?.message || error.message || 'Could not save your draft. Please try again.';
      setSaveError(message);
      setAutosaveStatus('Save failed — your changes are still on this page');
      toast.error(message);
    } finally {explicitSave.current=false;setCoverUploading(false);}
  };

  const persistDraft = useCallback(async () => {
    const current = payload();
    const serialized = JSON.stringify(current);
    if (serialized === lastSaved.current || busy || imageUploading || coverDirty || explicitSave.current) return;
    try {
      setAutosaveStatus('Saving to your account…');
      if (isEditing) {
        const result = await updateDraft.mutateAsync({ id, ...current, revision });
        setRevision(result.data?.revision ?? revision + 1);
      } else {
        const result = await createDraft.mutateAsync(current);
        const newId = result.data?._id;
        if (newId) navigate('/drafts/' + newId + '/edit', { replace: true });
      }
      lastSaved.current = serialized;
      setAutosaveStatus('Saved to your account');
    } catch {
      setAutosaveStatus('Autosave failed — use Save draft to retry');
    }
  }, [title, content, excerpt, coverImage, tagsInput, isEditing, id, busy, imageUploading, coverDirty, updateDraft, createDraft, navigate, revision]);

  useEffect(() => {
    if (!loaded || imageUploading || coverDirty) return undefined;
    if (autosaveTimer.current) window.clearTimeout(autosaveTimer.current);
    autosaveTimer.current = window.setTimeout(persistDraft, 1200);
    return () => { if (autosaveTimer.current) window.clearTimeout(autosaveTimer.current); };
  }, [loaded, title, content, excerpt, coverImage, tagsInput, imageUploading, coverDirty, persistDraft]);
  const handlePublish = async () => {
    if(imageUploading||busy||explicitSave.current)return;
    explicitSave.current=true;setCoverUploading(true);clearTimeout(autosaveTimer.current);
    setSaveError('');
    let savedDraftId = id || null;
    try {
      const saved = await save();
      savedDraftId = savedDraftId || saved?._id || null;
      if (!savedDraftId) throw new Error('The draft could not be saved. Please try again.');
      lastSaved.current = JSON.stringify({...payload(),coverImage:saved?.coverImage||''});
      const result = await publishDraft.mutateAsync(savedDraftId);
      const post = result.data;
      navigate('/posts/' + (post?.slug || post?._id || ''));
    } catch (error) {
      const message = error.response?.data?.message || error.message || 'Could not publish this article. Your draft has been kept.';
      setSaveError(message);
      toast.error(message);
      // A newly-created draft must be opened by its ID after publish fails;
      // otherwise the next autosave could create a duplicate draft.
      if (!isEditing && savedDraftId) {
        navigate('/drafts/' + savedDraftId + '/edit', { replace: true });
      }
    } finally {explicitSave.current=false;setCoverUploading(false);}
  };

  if (isEditing && isLoading) return <main className="container-narrow" style={{ paddingTop: '4rem' }}><div className="skeleton" style={{ height: '18rem' }} /></main>;
  if (isEditing && isError) return <main className="container-narrow page-error-state" role="alert" style={{ paddingTop: '4rem' }}><div className="card"><h2>Could not load this draft</h2><p style={{ color: 'var(--text-secondary)' }}>Check your connection or access permissions, then try again.</p><div className="app-error-actions"><button type="button" className="btn btn-primary" onClick={() => retryDraft()}>Try again</button><Link to="/drafts" className="btn btn-secondary">Back to drafts</Link></div></div></main>;
  if (isEditing && !draft) return <main className="container-narrow" style={{ paddingTop: '4rem' }}><p>Draft not found or you don't have permission to access it.</p><Link to="/drafts">Back to drafts</Link></main>;

  return (
    <main className="container-narrow publishing-page" style={{ paddingTop: '3rem', paddingBottom: '4rem' }}>
      <Link to="/drafts" className="btn btn-secondary btn-sm" style={{ marginBottom: '1.5rem' }}><ArrowLeft size={15} /> My drafts</Link>
      <section className="card publishing-card" aria-busy={busy}>
        <header className="publishing-heading">
          <div className="publishing-icon"><FileText size={20} /></div>
          <div><h1>{isEditing ? 'Continue your draft' : 'Start a draft'}</h1><p>{isEditing ? 'Collaborators can edit this draft in real time.' : 'Only you can see this article until you publish it.'}</p>{isEditing && <small role="status">{collaborationStatus || (isConnected ? 'Connecting collaboration…' : 'Live collaboration offline')}</small>}</div>
          <span className="autosave-indicator" role="status" aria-live="polite">{autosaveStatus}</span>
        </header>
        <div className="form-group">
          <label className="form-label" htmlFor="draft-title">Article title</label>
          <input id="draft-title" className="form-input" maxLength={200} value={title} onChange={(event) => { setTitle(event.target.value); setSaveError(''); }} placeholder="Give your article a working title" />
        </div>
        <div className="form-group">
          <label className="form-label" htmlFor="draft-excerpt">Excerpt (optional)</label>
          <textarea id="draft-excerpt" className="form-input" rows={2} maxLength={300} value={excerpt} onChange={(event) => { setExcerpt(event.target.value); setSaveError(''); }} placeholder="A short introduction for readers" />
        </div>
        <ArticleCoverField value={coverImage} onChange={value=>{setCoverImage(value);setCoverDirty(true);setAutosaveStatus('Cover changes pending — use Save draft');setSaveError('');}} file={coverFile} onFileChange={file=>{setCoverFile(file);setCoverDirty(true);setSaveError('');}} busy={coverUploading} disabled={busy}/>
        <div className="form-group">
          <label className="form-label" htmlFor="draft-tags">Tags (comma separated)</label>
          <input id="draft-tags" className="form-input" value={tagsInput} onChange={(event) => { setTagsInput(event.target.value); setSaveError(''); }} placeholder="react, engineering, tutorials" />
        </div>
        {isEditing && draft?.author && user?._id === String(draft.author._id || draft.author) && <section className="form-group card" style={{ padding: '1rem' }}>
          <label className="form-label" htmlFor="draft-collaborator">Invite a collaborator by username</label>
          <div style={{ display: 'flex', gap: '0.5rem' }}>
            <input id="draft-collaborator" className="form-input" value={collaboratorUsername} onChange={(event) => setCollaboratorUsername(event.target.value)} placeholder="username" maxLength={30} />
            <button type="button" className="btn btn-secondary" onClick={inviteCollaborator} disabled={!collaboratorUsername.trim() || isInviting}>{isInviting ? 'Inviting…' : 'Invite'}</button>
          </div>
          <small>Only the draft owner can invite collaborators. Changes sync live while both editors are connected.</small>
        </section>}
        {saveError && <div className="publishing-error" role="alert"><strong>Unable to complete this action</strong><span>{saveError}</span></div>}
        <AIWritingAssistant key={id || 'new'} content={content} onChange={(value) => { setContent(value); setSaveError(''); }} disabled={busy} />
        <div className="form-group">
          <label className="form-label" htmlFor="draft-content">Article content</label>
          <MarkdownEditor value={content} onChange={(value) => { setContent(value); setSaveError(''); }} error={Boolean(saveError)} onImageUpload={uploadImage} onUploadBusyChange={setInlineUploading} />
        </div>
        <footer className="editor-action-bar" aria-label="Draft actions">
          <button type="button" className="btn btn-secondary editor-action" onClick={handleSave} disabled={busy || imageUploading} aria-busy={createDraft.isPending || updateDraft.isPending}>
            {createDraft.isPending || updateDraft.isPending ? <Loader2 size={17} className="editor-action-spinner" aria-hidden="true" /> : <Save size={17} aria-hidden="true" />}
            <span>{createDraft.isPending || updateDraft.isPending ? 'Saving…' : 'Save draft'}</span>
          </button>
          {isDraftOwner && <button type="button" className="btn btn-primary editor-action editor-primary-action" onClick={handlePublish} disabled={busy || imageUploading || title.trim().length < 3 || content.trim().length < 10} aria-busy={publishDraft.isPending}>
            {publishDraft.isPending ? <Loader2 size={17} className="editor-action-spinner" aria-hidden="true" /> : <Send size={17} aria-hidden="true" />}
            <span>{publishDraft.isPending ? 'Publishing…' : 'Publish article'}</span>
          </button>}
        </footer>
        <p style={{ color: 'var(--text-muted)', fontSize: '0.8rem', marginTop: '0.75rem' }}>Publishing requires a title of at least 3 characters and content of at least 10 characters. Saving a draft has no minimum content requirement.</p>
      </section>
    </main>
  );
};

export default DraftEditor;
