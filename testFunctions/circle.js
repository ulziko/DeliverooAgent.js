import dotenv from 'dotenv'
dotenv.config({path: '../.env', override: true})
import { DjsConnect } from "@unitn-asa/deliveroo-js-sdk/client";


// connect to the server 
const socket = DjsConnect();
let previous = 'right';
async function cycleLoop() {
    let moved = false;
    while (true) {
        const current = { up: 'down', right: 'left', down: 'up', left: 'right' }[previous];
        
        try {
            await socket.emitMove(current).then((result) => {
                if(result){
                    console.log("move to ", + current);
                    moved = true;
                    previous=current;
                }
            }

        );
        }
         catch (error) {
            console.error(error);
        }
    }
}

cycleLoop();