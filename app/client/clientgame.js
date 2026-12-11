// clientgame.js
"use strict";

import DrawAction from "./class/drawAction.js";
import Message from "./class/message.js";
import ChatAction from "./class/chatAction.js";
import {
  createStartGameButton,
  displayStartGameButton,
  displayChatMessage,
  displayChatMessageList,
  renderTimer,
  renderUsers,
  renderWordChoice,
} from "./components/userInterface.js";
import HexColorConverter from "./class/hexColorConverter.js";
import { requests as requestTypes, responses as responseTypes, subprotocol } from "../shared/protocol.json";
import Translator from "./class/translator.js";

/**
 * Instance of the HexColorConverter class.
 * @type {HexColorConverter}
 */
const converter = new HexColorConverter();

export default class ClientGame {
  /**@type {string} */
  #name; // user name
  #translator;
  #currentLanguage;

  /**
   * Constructor to instanciate the ClientGame
   */
  constructor() {
    this.canDraw = false;
    this.#translator = new Translator();
    this.#currentLanguage = localStorage.getItem("preferredLanguage") || "de";
    document.getElementById("languageSelect").value = this.#currentLanguage;

    this.translateUI();

    this.lobbyList = []; // Neue Property zum Speichern der Lobby-Daten
    // Event listener for reload button
    document
      .getElementById("reloadLobbyListButton")
      .addEventListener("click", window.reloadLobbyList);
  }

  /**
   * Opens a WebSocket connection to the server.
   */
  openWebSocket() {
    let configuredWsUrl = null;

    if (
      typeof window !== "undefined" &&
      window.KRITZEL_CONFIG &&
      typeof window.KRITZEL_CONFIG.wsUrl === "string"
    ) {
      const trimmedUrl = window.KRITZEL_CONFIG.wsUrl.trim();
      if (trimmedUrl.length > 0) {
        configuredWsUrl = trimmedUrl;
      }
    }

    // Show loadingOverlay
    const loadingOverlay = document.getElementById("loadingOverlay");

    const wordSelectionPopup = document.querySelector(".word-selection-popup");

    const token = sessionStorage.getItem("kritzel.session");
    const protocols = token ? [subprotocol, `resume.${token}`] : [subprotocol];

    if (configuredWsUrl !== null) {
      this.socket = new WebSocket(configuredWsUrl, protocols);
    } else {
      // Determine WebSocket protocol based on current page protocol
      const protocol = location.protocol === "https:" ? "wss://" : "ws://";
      this.socket = new WebSocket(protocol + location.host + "/ws", protocols);
    }

    // Event handler for when the connection is opened
    this.socket.onopen = (event) => {
      createStartGameButton(this);
      displayStartGameButton();
      console.log("Socket opened");
      loadingOverlay.style.display = "none"; // Spinner verstecken
    };

    // Event handler for when the connection is closed
    this.socket.onclose = (event) => {
      console.log("Socket closed");
      loadingOverlay.style.display = "flex"; // Spinner zeigen
      wordSelectionPopup.style.display = "none"; // Word selection popup verstecken
    };

    // Event handler for any errors with the connection
    this.socket.onerror = (event) => {
      console.log("Socket error: " + JSON.stringify(event));
      loadingOverlay.style.display = "flex"; // Spinner zeigen
    };

    // Event handler for receiving messages from the server
    this.socket.onmessage = (event) => {
      //console.log("Nachricht vom Server empfangen:", event.data);
      let data = JSON.parse(event.data);
      if (data.type == responseTypes.chatMsgList) {
        // Update the chat display
        const chatMessages = document.querySelector(".chat-messages");
        displayChatMessageList(chatMessages, data.data.map((entry) => ({
          name: entry.kind === "guessed" ? "Server" : entry.own ? "You" : entry.name,
          msg: entry.kind === "guessed" ? `${entry.name} ✓` : entry.msg
        })));
      } else if (data.type == responseTypes.chatMsg) {
        // Update the chat display
        const chatMessages = document.querySelector(".chat-messages");
        const guessed = data.kind === "guessed";
        displayChatMessage(chatMessages, guessed ? `${data.name} ✓` : data.data, guessed ? "Server" : data.own ? "You" : data.name, guessed);
      } else if (data.type === responseTypes.pointList) {
        // 'pl' = PointList
        this.updateWithPoints(data.data);
      } else if (data.type === responseTypes.canvas2D) {
        // '2d' = Canvas data
        this.update(data.data);
      } else if (data.type === responseTypes.initWhiteCanvas) {
        data.data = Array.from({ length: 400 }, () => Array(600).fill(0));
        this.update(data.data);
      } else if (data.type === responseTypes.cookie) {
        this.setSessionCookie(data.data);
      } else if (data.type === responseTypes.userList) {
        this.setUserList(data.data);
      } else if (data.type === responseTypes.wordChoiceList) {
        console.log(data.data); // wordList
        const wordSelectionPopup = document.querySelector(
          ".word-selection-popup"
        );
        wordSelectionPopup.style.display = "flex";
        renderWordChoice(data.data, this);
      } else if (data.type === responseTypes.removeWordChoiceList) {
        const wordContainer = document.querySelector(".word-selection-popup");
        wordContainer.style.display = "none";
      } else if (data.type === responseTypes.choosingWordNotification) {
        console.log(data.data); // name from the drawer
        const drawerName = data.data;
        const popup = document.querySelector(".word-selection-popup");
        popup.style.display = "flex";
        const heading = document.createElement("h2");
        heading.textContent = `${drawerName} wählt gerade ein Wort …`;
        popup.replaceChildren(heading);
        // Disallow drawing and hide toolbar
        this.setDrawingState(false);
      } else if (data.type === responseTypes.endChoosingWordNotification) {
        console.log(data.data); // name from the drawer
        const popup = document.querySelector(".word-selection-popup");
        popup.style.display = "none";
      } else if (data.type === responseTypes.clock) {
        renderTimer(data.data);
      } else if (data.type === responseTypes.word) {
        document.getElementById("hint").innerText = data.data;
      } else if (data.type === responseTypes.drawPermission) {
        this.setDrawingState(data.data);
      } else if (data.type === responseTypes.menu) {
        const usernameInput = document.getElementById("usernameInput");
        const username = usernameInput ? usernameInput.value.trim() : null;

        if (!username || username.length < 1) {
          // console.log("Benutzername fehlt. Zeige Username-Modal an.");
          document.getElementById("usernameModal").style.display = "flex";
        } else {
          // console.log("Benutzername bereits gesetzt:", username);
        }
      } else if (data.type === responseTypes.lobbyList) {
        this.lobbyList = data.data;
        displayLobbyList(this.lobbyList);
      } else if (data.type === responseTypes.lobbyJoinMenu) {
        showLobbyMenu();
      } else if (data.type === responseTypes.lobbyCreateMenu) {
        showCreateLobby();
      } else if (data.type === responseTypes.nameCheck) {
        if (data.data === false) {
          hideLobbyMenu();
          hideCreateLobby();
          document.getElementById("usernameModal").style.display = "flex";
        }
      } else if (data.type === responseTypes.roundResultList) {
        window.showResultOverlay(data.data);
      } else if (data.type === responseTypes.endRoundResultList) {
        console.log("Remove ResultOverlay");
        window.hideResultOverlay();
      } else if (data.type === responseTypes.gameResultList) {
        window.showEndGameResultOverlay(data.data);
      } else if (data.type === responseTypes.cycleCount) {
        const { current, total } = data.data;
        //console.log(`Aktueller Zyklus: ${current}, Gesamtzyklen: ${total}`);
        updateRoundDisplay(current, total);
      } else if (data.type === responseTypes.showLobbyContent) {
        document.querySelector(".row").classList.remove("hidden-background");
      }
    };
  }

  setUserList(data) {
    this.userList = data;
    renderUsers(this.userList);
  }

  /**
   * Retains the server-issued session token for this tab.
   * @param {string} cid Opaque resume token.
   */
  setSessionCookie(cid) {
    sessionStorage.setItem("kritzel.session", cid);
  }

  /**
   * Updates the canvas with a list of drawn points received from the server.
   * @param {Array<{x: number, y: number, color: string, thickness: number}>} data
   */
  updateWithPoints(data) {
    let canvasData = data;
    // Example: Point List
    //  [{x: 0, y: 0, color: 0},
    //  {x: 1, y: 1, color: 0}]

    // Access the canvas element
    let canvas = document.getElementById("drawingCanvas");
    if (!canvas) {
      console.error("Canvas not found");
      return;
    }
    let ctx = canvas.getContext("2d");

    // Calculate scaling factors based on current canvas size
    let scaleX = canvas.width / 600;
    let scaleY = canvas.height / 400;

    // Enable image smoothing for better quality
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";

    ctx.lineCap = "round";
    ctx.lineJoin = "round";

    // Iterate through each point and draw it
    for (let i = 0; i < canvasData.length; i++) {
      let point = canvasData[i];
      let hexColor = converter.intToHex(point.color);

      // Convert hex color to RGB string
      let rgb = hexToRgb(hexColor);
      if (!rgb) {
        // If invalid color, default to white
        rgb = { r: 255, g: 255, b: 255 };
      }
      let rgbString = `rgb(${rgb.r}, ${rgb.g}, ${rgb.b})`;

      // Set the fill style to the RGB string
      ctx.fillStyle = rgbString;

      // Scale the x and y coordinates
      let scaledX = point.x * scaleX;
      let scaledY = point.y * scaleY;

      // Draw a small rectangle (1x1 pixel) at the scaled position
      ctx.fillRect(scaledX, scaledY, 1, 1);
    }

    /**
     * Converts a hex color code to an RGB object.
     * @param {string} hex - The hex color code.
     * @returns {{r: number, g: number, b: number}} The RGB representation.
     */
    function hexToRgb(hex) {
      // Remove '#' if present
      hex = hex.replace(/^#/, "");

      if (hex.length === 3) {
        // Expand shorthand form (#03F => #0033FF)
        hex = hex
          .split("")
          .map((c) => c + c)
          .join("");
      }

      if (hex.length !== 6) {
        return null;
      }

      let num = parseInt(hex, 16);
      let r = (num >> 16) & 255;
      let g = (num >> 8) & 255;
      let b = num & 255;

      return { r: r, g: g, b: b };
    }
  }

  /**
   * Updates the entire canvas based on the full Canvas data received from the server.
   * @param {Array<Array<string>>} data
   */
  update(data) {
    let canvasData = data;

    //console.log("Update Canvas");

    // Access the canvas element
    let canvas = document.getElementById("drawingCanvas");
    if (!canvas) {
      console.error("Canvas not found");
      return;
    }
    let ctx = canvas.getContext("2d");

    // Create an ImageData object with dimensions 600x400
    let imageData = ctx.createImageData(600, 400); // Width 600, Height 400

    // Loop through canvasData and set the pixel data
    for (let y = 0; y < 400; y++) {
      for (let x = 0; x < 600; x++) {
        let hexColor = canvasData[y][x]; // Should be '#RRGGBB'

        let index = (y * 600 + x) * 4;

        let rgb = hexToRgb(converter.intToHex(hexColor));

        if (!rgb) {
          // If invalid color, default to white
          rgb = { r: 255, g: 255, b: 255 };
        }

        imageData.data[index] = rgb.r;
        imageData.data[index + 1] = rgb.g;
        imageData.data[index + 2] = rgb.b;
        imageData.data[index + 3] = 255; // Alpha channel
      }
    }

    // Create a temporary canvas to scale the imageData
    let tempCanvas = document.createElement("canvas");
    tempCanvas.width = 600;
    tempCanvas.height = 400;
    let tempCtx = tempCanvas.getContext("2d");

    // Put the imageData onto the temporary canvas
    tempCtx.putImageData(imageData, 0, 0);

    // Clear the main canvas
    ctx.clearRect(0, 0, canvas.width, canvas.height);

    // Draw the temp canvas onto the main canvas, scaling it to fit
    ctx.drawImage(tempCanvas, 0, 0, canvas.width, canvas.height);

    /**
     * Converts a hex color code to an RGB object.
     * @param {string} hex - The hex color code.
     * @returns {{r: number, g: number, b: number}} The RGB representation.
     */
    function hexToRgb(hex) {
      // Remove '#' if present
      hex = hex.replace(/^#/, "");

      if (hex.length === 3) {
        // Expand shorthand form (#03F => #0033FF)
        hex = hex
          .split("")
          .map((c) => c + c)
          .join("");
      }

      if (hex.length !== 6) {
        return null;
      }

      let num = parseInt(hex, 16);
      let r = (num >> 16) & 255;
      let g = (num >> 8) & 255;
      let b = num & 255;

      return { r: r, g: g, b: b };
    }
  }

  //-------------------------------------
  //----------SENDING FUNCTIONS----------
  //-------------------------------------

  /**
   * Sends a draw action directly to the server.
   * @param {string} tool - 'pen' | 'eraser' | 'fill': Tool used for the draw action.
   * @param {number} x - x-coordinate of the pixel to draw on.
   * @param {number} y - y-coordinate of the pixel to draw on.
   * @param {string} color - Color code in hexadecimal notation.
   * @param {number} thickness - Thickness of the draw action.
   */
  sendDrawAction(tool = "pen", x = 0, y = 0, color = "#000000", thickness = 3) {
    let _tool = "pen";

    if (tool === "pen") _tool = "pen";
    if (tool === "eraser") _tool = "eraser";
    if (tool === "fill") _tool = "fill";
    if (tool === "fill") _tool = "fill";

    let action = new DrawAction(
      _tool,
      x,
      y,
      converter.hexToInt(color),
      thickness
    );
    let message = new Message(requestTypes.draw, action);

    let _message = JSON.stringify(message);

    this.send(_message);
  }

  /**
   * Asks the server to clear the whole board.
   */
  sendClearAction() {
    let action = new DrawAction("clear", 0, 0, "", 0);
    let message = new Message(requestTypes.draw, action);

    this.send(JSON.stringify(message));
  }

  /**
   * Asks the server to fill the whole board into one color.
   * @param {string} color  color code in hexadecimal notation.
   */
  sendFillAction(x = 0, y = 0, color = "#000000") {
    let action = new DrawAction("fill", x, y, converter.hexToInt(color), 0);
    let message = new Message(requestTypes.draw, action);

    this.send(JSON.stringify(message));
  }

  /**
   * Requests the server to send the current Canvas data
   */
  sendGetCanvasAction() {
    let message = new Message(requestTypes.getCanvas, null);
    this.send(JSON.stringify(message));
  }

  /**
   * Sends the client chat message to the other clients
   * @param {*} chatMessage client chat message
   */
  sendChatAction(chatMessage) {
    let timestamp = new Date();
    let action = new ChatAction(chatMessage, timestamp);
    let message = new Message(requestTypes.addChatMsg, action);
    this.send(JSON.stringify(message));
  }

  /**
   * Requests the server to send the all chat messages
   */
  sendGetChatAction() {
    let message = new Message(requestTypes.getAllChatMsg, null);
    this.send(JSON.stringify(message));
  }

  /**
   * Sends the client name to the server
   * @param {string} name client name
   */
  sendNameAction(name) {
    let message = new Message(requestTypes.setName, { name: name });
    this.send(JSON.stringify(message));
  }

  /**
   * Requests the server to send the user list
   */
  sendGetUserListAction() {
    let message = new Message(requestTypes.getUserList, null);
    this.send(JSON.stringify(message));
  }

  /**
   * Requests the server to send reconnect data
   */
  sendGetReconnectDataAction() {
    let message = new Message(requestTypes.getReconnectData, null);
    this.send(JSON.stringify(message));
  }

  /**
   * Sends the choosen word to the server
   * @param {string} word word to send
   */
  sendWordAction(word) {
    let message = new Message(requestTypes.setWord, word);
    this.send(JSON.stringify(message));
    console.log("Word sent: " + JSON.stringify(message));
  }

  /**
   * Sends the game start action to the server
   */
  sendGameStartAction() {
    console.log("sendGameStartAction aufgerufen");
    let message = new Message(requestTypes.startGame, null);
    console.log("Sende Nachricht:", message);
    this.send(JSON.stringify(message));
  }

  /**
   *  Sends the game end action to the server
   * @param {int} lobbyID id of the lobby
   * @param {string?} code lobby code
   */
  sendJoinLobbyAction(lobbyID, code) {
    let message = new Message(requestTypes.joinLobby, {
      lobbyID: lobbyID,
      code: code,
    });
    this.send(JSON.stringify(message));
    displayStartGameButton();
  }

  sendJoinRandomLobbyAction() {
    let message = new Message(requestTypes.joinRandomLobby, null);
    this.send(JSON.stringify(message));
    displayStartGameButton();
  }

  /**
   * Sends the leave lobby action to the server
   */
  sendLeaveLobbyAction() {
    let message = new Message(requestTypes.leaveLobby, null);
    this.send(JSON.stringify(message));
  }

  /**
   * Sends the create lobby action to the server
   * @param {boolean} isPublic true public or false private lobby
   * @param {string} code lobby code
   */
  sendCreateLobbyAction(
    isPublic,
    code,
    lobbyName,
    roundCount,
    roundTimer,
    playerCount
  ) {
    let message = new Message(requestTypes.createLobby, {
      isPublic: isPublic,
      code: code,
      lobbyName: lobbyName,
      roundCount: roundCount,
      roundTimer: roundTimer,
      playerCount: playerCount,
    });
    this.send(JSON.stringify(message));
    displayStartGameButton();
  }

  /**
   * Sends the get lobby list action to the server
   */
  sendGetLobbyListAction() {
    let message = new Message(requestTypes.getLobbyList, null);
    this.send(JSON.stringify(message));
  }

  //-------------------------------------
  //-----------HELP FUNCTIONS------------
  //-------------------------------------

  /**
   * Sends a message over the WebSocket.
   * @param {string} message
   */
  send(message) {
    if (this.socket && this.socket.readyState === WebSocket.OPEN) {
      //console.log("WebSocket sendet Nachricht:", message);
      this.socket.send(message);
    } else {
      console.error(
        "WebSocket is not open. Ready state:",
        this.socket.readyState
      );
    }
  }

  //-------------------------------------
  //---Client-Side Drawing States--------
  //-------------------------------------

  setDrawingState(canDraw) {
    this.canDraw = canDraw;
    this.updateToolbarVisibility();
  }

  getCanDraw() {
    return this.canDraw;
  }

  setCanDraw(value) {
    this.canDraw = value;
  }

  updateToolbarVisibility() {
    const toolbar = document.querySelector(".toolbar");
    toolbar.style.display = this.canDraw ? "flex" : "none";
  }

  setLanguage(language) {
    // Sprache setzen
    this.#currentLanguage = language;

    // Im localStorage speichern
    localStorage.setItem("preferredLanguage", language);

    // UI aktualisieren
    this.translateUI();

    // Dropdown aktualisieren
    const languageSelect = document.getElementById("languageSelect");
    if (languageSelect) {
      languageSelect.value = language;
    }
  }

  // Beispiel für Verwendung in renderUI Methoden
  renderWordChoice(words) {
    const translatedTitle = this.#translator.translate(
      "{{CHOOSE_WORD}}",
      this.#currentLanguage
    );

    const wordContainer = document.querySelector(".word-selection-popup");
    wordContainer.innerHTML = `
      <h2>${translatedTitle}</h2>
      <div class="word-options">
        ${words
          .map((word) => `<div class="word-option">${word}</div>`)
          .join("")}
      </div>
    `;
  }

  translateUI() {
    const textElements = document.querySelectorAll(
      "h1, h2, h3, h4, h5, h6, p, span, button, label, div"
    );

    textElements.forEach((el) => {
      for (const node of el.childNodes) {
        if (node.nodeType === Node.TEXT_NODE) {
          const originalText = node.textContent.trim();
          const tokenMatch = originalText.match(
            this.#translator.getTokenPattern()
          );

          if (tokenMatch) {
            if (!el.hasAttribute("data-original-text")) {
              el.setAttribute("data-original-text", originalText);
            }
            const translatedText = this.#translator.translate(
              originalText,
              this.#currentLanguage
            );
            node.textContent = translatedText;
          }
        }
      }
    });

    const elementsWithPlaceholder = document.querySelectorAll("[placeholder]");
    elementsWithPlaceholder.forEach((el) => {
      const placeholder = el.getAttribute("placeholder");
      const originalPlaceholder =
        el.getAttribute("data-original-placeholder") || placeholder;
      const tokenMatch = originalPlaceholder.match(
        this.#translator.getTokenPattern()
      );

      if (tokenMatch) {
        if (!el.hasAttribute("data-original-placeholder")) {
          el.setAttribute("data-original-placeholder", originalPlaceholder);
        }
        const translatedPlaceholder = this.#translator.translate(
          originalPlaceholder,
          this.#currentLanguage
        );
        el.setAttribute("placeholder", translatedPlaceholder);
      }
    });

    const translatedElements = document.querySelectorAll(
      "[data-original-text]"
    );
    translatedElements.forEach((el) => {
      const originalText = el.getAttribute("data-original-text");
      el.textContent = this.#translator.translate(
        originalText,
        this.#currentLanguage
      );
    });
  }
};
