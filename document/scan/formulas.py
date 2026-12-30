"""Pictures of formulas as LaTeX: Pix2Text's encoder as it is published, its small decoder in torch, which remembers what it
has read (the published one reads everything again for each letter)."""
import json
import numpy as np, onnxruntime, torch
from huggingface_hub import hf_hub_download
from tokenizers import Tokenizer
from transformers import AutoImageProcessor, TrOCRConfig, TrOCRForCausalLM

MODEL, REVISION = "breezedeus/pix2text-mfr-1.5", "1cef9f0bdcd6a4c63df7de1311fb0894593340cc"
START, END, LONG, LONGEST = 1, 2, 400, 1000
LAYER = [f"{part}.{name}.weight" for part in ("self_attn", "encoder_attn") for name in ("q_proj", "k_proj", "v_proj", "out_proj")] + ["fc1.weight", "fc2.weight"]


def fields(data, at, end):
    """The fields of a protobuf message: (number, value), where a nested one is its (from, to) in `data`."""
    def number():
        nonlocal at
        value = shift = 0
        while True:
            byte = data[at]
            at += 1
            value |= (byte & 127) << shift
            shift += 7
            if byte < 128:
                return value
    while at < end:
        tag = number()
        kind = tag & 7
        if kind == 0:
            yield tag >> 3, number()
        else:
            long = number() if kind == 2 else 8 if kind == 1 else 4
            yield tag >> 3, (at, at + long)
            at += long


def weights(path):
    """The weights in an ONNX file, by name: model.graph (7), its initializers (5), their dims (1), type (2: 1 is float), name (8) and bytes (9)."""
    data, found = open(path, "rb").read(), {}
    for graph in (value for field, value in fields(data, 0, len(data)) if field == 7):
        for tensor in (value for field, value in fields(data, *graph) if field == 5):
            told = list(fields(data, *tensor))
            raw = next((value for field, value in told if field == 9), None)
            if (2, 1) in told and raw:
                name = data[slice(*next(value for field, value in told if field == 8))].decode()
                found[name] = torch.from_numpy(np.frombuffer(data[slice(*raw)], np.float32).copy()).reshape([value for field, value in told if field == 1])
    return found


class Formulas:
    def __init__(self, device):
        file = lambda name: hf_hub_download(MODEL, name, revision=REVISION)
        config, held = TrOCRConfig(**json.load(open(file("config.json"), encoding="utf-8"))["decoder"]), weights(file("decoder_model.onnx"))
        # The exporter turned the matrices of the layers around and numbered them in the order they are used.
        turned = [held[name].T for name in sorted((name for name in held if name.startswith("onnx::MatMul_")), key=lambda name: int(name.split("_")[-1]))]
        state = {name.removeprefix("decoder."): value for name, value in held.items() if name.startswith("decoder.")}
        state |= {f"model.decoder.layers.{i // len(LAYER)}.{LAYER[i % len(LAYER)]}": value for i, value in enumerate(turned[:-1])}
        self.decoder = TrOCRForCausalLM(config).eval()
        self.decoder.load_state_dict(state | {"output_projection.weight": turned[-1]})
        self.decoder.to(device)
        self.device, self.look = device, AutoImageProcessor.from_pretrained(MODEL, revision=REVISION)
        self.encoder, self.tokenizer = onnxruntime.InferenceSession(file("encoder_model.onnx"), providers=["CPUExecutionProvider"]), Tokenizer.from_file(file("tokenizer.json"))

    @torch.inference_mode()
    def read(self, images, longest=LONG):
        """[(LaTeX, how sure the reader is of it)]; no LaTeX where it does not come to an end."""
        pixels = self.look(images=images, return_tensors="np").pixel_values.astype(np.float32)
        hidden = torch.from_numpy(self.encoder.run(None, {"pixel_values": pixels})[0]).to(self.device)
        token, past, tokens, sure = torch.full((len(images), 1), START, device=self.device), None, [], []
        ended = torch.zeros(len(images), dtype=torch.bool, device=self.device)
        while len(tokens) < longest and not ended.all():
            told = self.decoder(input_ids=token, encoder_hidden_states=hidden, past_key_values=past, use_cache=True)
            certain, best = told.logits[:, -1].softmax(-1).max(-1)
            tokens.append(torch.where(ended, END, best))
            sure.append(torch.where(ended, torch.nan, certain))
            ended |= best == END
            token, past = tokens[-1][:, None], told.past_key_values
        rows, sure = torch.stack(tokens, 1).tolist(), torch.stack(sure, 1).nanmean(1).tolist()
        return [(self.tokenizer.decode([one for one in row if one > END]).strip(), round(certain, 3)) if END in row else (None, 0) for row, certain in zip(rows, sure)]
