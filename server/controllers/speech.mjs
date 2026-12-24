// The voices that read aloud.
import { Refusal, body } from '../http.mjs';
import { LONGEST } from '../services/speech.mjs';

export function createSpeechController(speech) {
    return {
        voices: async () => ({ json: await speech.voices().catch(() => { throw new Refusal(502, 'tts.voices'); }) }),
        speak: async req => {
            const { text, voice } = await body(req);
            if (typeof text !== 'string' || !text.trim() || text.length > LONGEST || !(await speech.voices()).some(({ name }) => name === voice)) {
                throw new Refusal(400, 'server.badSpeechRequest');
            }
            return { json: await speech.say(text, voice, req.gone).catch(() => { throw new Refusal(502, 'server.ttsSilent'); }) };
        }
    };
}
