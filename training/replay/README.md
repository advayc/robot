# Portable training inputs

These files contain only the public rows the learner needs. Reproduce them with `python training/sources.py --rebuild` after installing the development requirements. Use `--verify` to compare them to the pinned upstream inputs without changing the files.

- [huric.jsonl](huric.jsonl) derives from [HuRIC 2.1](https://github.com/crux82/huric/tree/685c87c8d650cf4f0479843153ca48caa9c7bc46), copyright 2020 Danilo Croce, under [Apache 2.0](../../public/licenses/huric.txt). Each of the 656 English records is a lowercased sentence and its ordered list of semantic frame names. The loader discards the remaining XML annotations.
- [panda.npz](panda.npz) derives from [av120’s simulated Panda trajectories](https://huggingface.co/datasets/av120/panda-pick-place-lerobot-14-24-53_01-06-2026/tree/c77ec27fc66a8447ed569c5dcdd69181ba12beb5), marked MIT by the publisher. Each array corresponds to an episode. The four float columns encode phase, commanded finger opening fraction, tool height above the grasp in metres and progress along the transfer. The first eight arrays supply training. The last two supply diagnostics. The file contains no camera video.

## MIT notice for the Panda demonstration data

Franka Panda Pick-and-Place, av120. Source release under the MIT license.

Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the “Software”), to deal in the Software without restriction, including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED “AS IS”, WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.
