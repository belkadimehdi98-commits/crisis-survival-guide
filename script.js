(() => {
  'use strict';
  const form = document.getElementById('comment-form');
  const list = document.getElementById('comments-list');
  const state = document.getElementById('comments-state');
  const status = document.getElementById('comment-status');
  const button = form.querySelector('button[type="submit"]');
  let comments = [];
  let receipts = {};
  try { receipts = JSON.parse(localStorage.getItem('crisis-comment-receipts') || '{}') || {}; } catch {}
  function notify(message, error = false) { status.textContent = message; status.dataset.error = String(error); }
  function saveReceipts() { try { localStorage.setItem('crisis-comment-receipts', JSON.stringify(receipts)); } catch {} }
  async function request(method = 'GET', body) {
    const response = await fetch('/api/comments', { method, cache: 'no-store', ...(body ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {}) });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || 'Comments are temporarily unavailable. Please try again.');
    return data;
  }
  function render() {
    list.replaceChildren();
    state.textContent = comments.length ? '' : 'Be the first to share your thoughts.';
    for (const comment of comments) {
      const card = document.createElement('article');
      card.className = 'reader-comment';
      const author = document.createElement('strong');
      author.textContent = comment.name + (comment.location ? ', ' + comment.location : '');
      const time = document.createElement('time');
      time.dateTime = comment.createdAt;
      time.textContent = new Date(comment.createdAt).toLocaleDateString(undefined, {year:'numeric', month:'long', day:'numeric'});
      const message = document.createElement('p');
      message.textContent = comment.message;
      card.append(author, time, message);
      if (receipts[comment.id]) {
        const remove = document.createElement('button');
        remove.type = 'button';
        remove.textContent = 'Remove my comment';
        remove.addEventListener('click', async () => {
          if (!window.confirm('Remove your comment permanently?')) return;
          remove.disabled = true;
          try {
            await request('DELETE', {id:comment.id, receipt:receipts[comment.id]});
            delete receipts[comment.id]; saveReceipts();
            comments = comments.filter(c => c.id !== comment.id); render();
            notify('Your comment was removed.');
          } catch (error) { notify(error.message, true); remove.disabled = false; }
        });
        card.append(remove);
      }
      list.append(card);
    }
  }
  async function load() {
    try { const data = await request(); comments = data.comments; render(); }
    catch (error) { state.textContent = 'Comments could not be loaded. Please refresh to try again.'; }
  }
  form.addEventListener('submit', async event => {
    event.preventDefault();
    button.disabled = true; button.textContent = 'Posting…';
    notify('');
    const values = Object.fromEntries(new FormData(form));
    try {
      const data = await request('POST', values);
      receipts[data.comment.id] = data.receipt; saveReceipts();
      comments = [data.comment, ...comments.filter(c => c.id !== data.comment.id)].slice(0, 50);
      render(); form.reset();
      notify('Thank you. Your comment has been published.');
    } catch (error) { notify(error.message, true); }
    finally { button.disabled = false; button.textContent = 'Post Comment'; }
  });
  load();
})();
