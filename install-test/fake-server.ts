// Un server de mentira, para que lo siga el panel instalado: contesta la consulta de estado y deja anotado su puerto.
import { writeFileSync } from "node:fs";
import { answerWell, startFakeGame } from "../test/fake-game.ts";

const game = await startFakeGame({ after: () => {} }, answerWell({ online: 2 }));
writeFileSync(process.argv[2]!, String(game.port));
