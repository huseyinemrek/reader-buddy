// Real pictures, from the image tools of the ChatGPT and Google AI Pro accounts. `paint` gives `work` a painter,
// draw(prompt, { change, size }), which answers with the picture as an image file; `change` is a picture of before that it alters.
// Every picture is written down among the calls (calls.mjs), as `about` ({ kind, label, bookId }) says.
import { createCanvas, loadImage } from '@napi-rs/canvas';
import { ModelTrouble } from './session.mjs';

export async function paint({ accounts, provider, model: wanted, about = {}, signal }, work) {
    const { name } = accounts.providers[provider];
    const drawing = (turn, conversation) => {
        const painting = draw => work(async (prompt, options) => (await turn(prompt, async history => { const { image, ...told } = await draw(prompt, { ...options, history }); return { ...told, image, text: `${told.text || ''}\n[${Math.round(image.length / 1024)} KB]`.trim() }; })).image);
        return provider === accounts.pro.id ? accounts.pro.paint({ signal, conversation }, painting) : painterOf({ accounts, provider, wanted, name, signal }).then(painting);
    };
    try { return await (accounts.calls ? accounts.calls.record({ ...about, provider, model: wanted, signal }, drawing) : drawing((_, ask) => ask())); }
    catch (error) { if (signal?.aborted) throw signal.reason; throw ModelTrouble.of(error, name); }
}

/** ChatGPT remembers nothing between two pictures, so what was said before and the picture to change go along. */
async function painterOf({ accounts, provider, wanted, name, signal }) {
    const runtime = await accounts.of(provider), model = runtime.getModel(provider, wanted);
    if (!model) throw new ModelTrouble('gone', { name });
    return async (prompt, { change = null, size = '1024x1024', history = [] } = {}) => {
        let image = null, refusal = null;
        const content = [{ type: 'text', text: prompt }, ...(change ? [{ type: 'image', data: change.toString('base64'), mimeType: 'image/webp' }] : [])];   // (what is kept, and what this account makes, is webp)
        const answer = await runtime.complete(model, { messages: [...history, { role: 'user', content, timestamp: Date.now() }] }, {
            signal, transport: 'sse', reasoningEffort: 'low',
            onPayload: body => ({ ...body, tools: [{ type: 'image_generation', output_format: 'webp', size }], tool_choice: { type: 'image_generation' } }),
            onProviderStreamEvent: event => {
                if (event?.type !== 'response.output_item.done' || event.item?.type !== 'image_generation_call') return;
                image = event.item.result || image; refusal = event.item.error || refusal;
            }
        });
        await runtime.settleCredentialWrites();
        signal?.throwIfAborted();
        if (image) return { image: Buffer.from(image, 'base64'), usage: answer.usage, text: (answer.content || []).map(part => part.text || '').join('') };
        if (answer.stopReason === 'error') throw new Error(answer.errorMessage || '?');
        if (refusal?.code === 'moderation_blocked') throw new ModelTrouble('pictureRefused', { name });
        throw new ModelTrouble('noDrawing', {});
    };
}

/** A picture as it is kept, at most `edge` wide and high; `square` keeps the middle of it. */
export async function kept(picture, { edge, square = false }) {
    const image = await loadImage(picture), short = Math.min(image.width, image.height), width = square ? short : image.width, height = square ? short : image.height;
    const scale = Math.min(1, edge / Math.max(width, height)), canvas = createCanvas(Math.round(width * scale), Math.round(height * scale));
    canvas.getContext('2d').drawImage(image, (image.width - width) / 2, (image.height - height) / 2, width, height, 0, 0, canvas.width, canvas.height);
    return canvas.encode('webp', 84);
}
