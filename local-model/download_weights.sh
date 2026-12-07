#!/bin/zsh
# Downloads the weights for the img2img-turbo sketch model: SD-Turbo from Hugging Face (about 5 GB) and the
# sketch LoRA from CMU. Run this in your own Terminal; the Claude session's sandbox cannot reach these hosts.
set -e
cd "$(dirname "$0")"

echo "Downloading SD-Turbo (tokenizer, text encoder, UNet, VAE, scheduler) into the Hugging Face cache..."
.venv/bin/huggingface-cli download stabilityai/sd-turbo \
  model_index.json \
  scheduler/scheduler_config.json \
  tokenizer/merges.txt tokenizer/special_tokens_map.json tokenizer/tokenizer_config.json tokenizer/vocab.json \
  text_encoder/config.json text_encoder/model.safetensors \
  unet/config.json unet/diffusion_pytorch_model.safetensors \
  vae/config.json vae/diffusion_pytorch_model.safetensors

echo "Downloading the sketch LoRA..."
mkdir -p img2img-turbo/checkpoints
curl -L --fail -o img2img-turbo/checkpoints/sketch_to_image_stochastic_lora.pkl \
  https://www.cs.cmu.edu/~img2img-turbo/models/sketch_to_image_stochastic_lora.pkl

echo "Done."
du -sh ~/.cache/huggingface/hub/models--stabilityai--sd-turbo img2img-turbo/checkpoints
