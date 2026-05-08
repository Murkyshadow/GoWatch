package main

import (
	"fmt"
	"html"
	"html/template"
	"log"
	"math/rand"
	"net"
	"net/http"
	"os"
	"time"

	"github.com/gorilla/websocket"
)

type ViewerState struct {
	Name      string
	Time      float64
	Paused    bool
	Alive     bool
	UpdatedAt time.Time
}

type RoomState struct {
	nowVideoURL  string
	nowTimeVideo float64
	paused       bool
	Timestamp    time.Time
}

var ( // глобальные переменные
	// upgrader     = websocket.Upgrader{CheckOrigin: func(r *http.Request) bool { return true }}
	upgrader = websocket.Upgrader{
		CheckOrigin: func(r *http.Request) bool {
			origin := r.Header.Get("Origin")
			return origin == "https://gowatch.serveousercontent.com" || origin == "http://localhost:3000" || origin == "https://gowatch.serveo.net"
		},
	}

	mainRoomState = RoomState{}
	viewersAlive  = map[*websocket.Conn]bool{}
	allViewers    = map[*websocket.Conn]*ViewerState{}
	defaultNames  = []string{
		"Анонимный енот",
		"Ниндзя в тумане",
		"Безликий странник",
		"Просто прохожий",
		"Слишком скрытный",
		"Кот в мешке",
		"Тёмная лошадка",
		"Огурец на анониме",
		"Неопознанный волшебник",
		"Призрак чата",
		"Кто-то там",
		"Мимо проходил",
		"Плюшевый детектив",
		"Шар загадок",
		"Маскарадный тип",
		"Яйцо сюрприз",
		"Человек-невидимка 2.0",
		"Пазл без коробки",
		"Случайный элемент",
		"Гость из космоса",
		"Сама загадочность",
		"Слишком крут для ника",
		"NoName",
		"Жопа максима"}
)

func mainPage(w http.ResponseWriter, r *http.Request) {
	tmpl, err := template.ParseFiles("templates/goWatch.html")
	if err != nil {
		fmt.Fprintf(w, "Ошибка загрузки страницы: %v", err)
		return
	}
	tmpl.Execute(w, nil)
}

func testPage(w http.ResponseWriter, r *http.Request) {
	tmpl, er := template.ParseFiles("templates/test.html")
	fmt.Println("Ошибка при отображении страницы:", er)
	tmpl.Execute(w, nil)
	// fmt.Fprintf(w, "<h1><b>goWatch</b></h1> Test page")
}

func logAction(w http.ResponseWriter, r *http.Request) {
	fmt.Println(r.Method)
	if r.Method == "POST" {
		userIP := r.RemoteAddr
		action := r.FormValue("action")
		video := r.FormValue("video")
		fmt.Println(userIP, action, video)
	}
}

func setPauseViewers(pause bool) {
	for conn := range viewersAlive {
		allViewers[conn].Paused = pause
	}
}

func setTimeViewers(t float64) {
	for conn := range viewersAlive {
		allViewers[conn].Time = t
		allViewers[conn].UpdatedAt = time.Now()
	}
}

func addViewers(msg map[string]interface{}) {
	// добавляем к сообщению все статусы
	var list []map[string]interface{}
	for _, state := range allViewers {
		item := map[string]interface{}{
			"name":      state.Name,
			"time":      state.Time,
			"paused":    state.Paused,
			"alive":     state.Alive,
			"timestamp": state.UpdatedAt.UnixMilli(), // миллисекунды
		}
		list = append(list, item)
	}

	// Формируем сообщение
	msg["viewers"] = list

}

func sendMSG(msg map[string]interface{}, connWS *websocket.Conn) {
	// рассылаем всем сообщение (себе только статусы - viewers)
	for otherConn := range viewersAlive { // рассылаем остальным пользователям данное действие
		if otherConn != connWS {
			otherConn.WriteJSON(msg)
		}
	}

	if list, ok := msg["viewers"]; ok && list != nil {
		updateMsg := map[string]interface{}{"viewers": list}
		connWS.WriteJSON(updateMsg)
	}
}

func videoSync(connWS *websocket.Conn) map[string]interface{} {
	// при входе и нажатию на кнопку пользватель синхронизируется с комнатой
	allViewers[connWS].Paused = mainRoomState.paused
	allViewers[connWS].Time = mainRoomState.nowTimeVideo
	allViewers[connWS].UpdatedAt = mainRoomState.Timestamp

	response := map[string]interface{}{
		"type":      "sync_response",
		"url":       mainRoomState.nowVideoURL,
		"time":      mainRoomState.nowTimeVideo,
		"paused":    mainRoomState.paused,
		"timestamp": mainRoomState.Timestamp.UnixMilli(),
	}

	return response
}

func updateRoom(url string, paused bool, TimeVideo float64) {
	mainRoomState = RoomState{nowVideoURL: url, paused: paused, Timestamp: time.Now(), nowTimeVideo: TimeVideo}
}

func wsConnHandler(w http.ResponseWriter, r *http.Request) {
	// обрабатываем все действия пользователей через вебсокет
	connWS, err := upgrader.Upgrade(w, r, nil) // такое же соединение на фронте создается
	if err != nil {
		fmt.Println("Ошибка websocket", err)
		return
	}

	userIP := r.RemoteAddr
	viewersAlive[connWS] = true // запомнили пользователя
	allViewers[connWS] = &ViewerState{Name: defaultNames[rand.Intn(len(defaultNames))], Time: 0, Paused: true, Alive: true, UpdatedAt: time.Now()}
	fmt.Println("User успешно добавлен", userIP)

	msg := map[string]interface{}{}
	addViewers(msg)
	sendMSG(msg, connWS)

	for {
		// connWS.SetReadDeadline(time.Now().Add(120 * time.Second))
		msg := map[string]interface{}{}
		err := connWS.ReadJSON(&msg) // ожидает нового cообщения с фронта

		if err != nil { // пользователь ушел
			if netErr, ok := err.(net.Error); ok && netErr.Timeout() {
				fmt.Println("Пользователь отключён по таймауту:", userIP)
			} else {
				fmt.Println("Соединение разорвано:", userIP)
			}

			delete(viewersAlive, connWS)
			connWS.Close()

			allViewers[connWS].Alive = false
			addViewers(msg)
			sendMSG(msg, connWS)

			break
		}

		msgType := msg["type"]

		switch msgType {
		case "load":
			url := msg["url"]
			fmt.Println("Load new video", url, userIP)
			updateRoom(url.(string), true, 0)
			setPauseViewers(true)
			setTimeViewers(0)
			msg["actor"] = allViewers[connWS].Name
		case "play":
			t, ok := msg["time"].(float64)
			if ok {
				allViewers[connWS].Time = t
				allViewers[connWS].UpdatedAt = time.Now()
			}
			updateRoom(mainRoomState.nowVideoURL, false, t)
			setPauseViewers(false)
			msg["actor"] = allViewers[connWS].Name
			println("Видео проигрывается")
		case "pause":
			t, ok := msg["time"].(float64)
			if ok {
				allViewers[connWS].Time = t
				allViewers[connWS].UpdatedAt = time.Now()
			}
			updateRoom(mainRoomState.nowVideoURL, true, t)
			setPauseViewers(true)
			msg["actor"] = allViewers[connWS].Name
			println("Видео поставлено на паузу")
		case "seek":
			t, ok := msg["time"].(float64)
			if ok {
				setTimeViewers(t)
			}
			updateRoom(mainRoomState.nowVideoURL, mainRoomState.paused, t)
			msg["actor"] = allViewers[connWS].Name
		case "join": // введенное имя
			name, ok := msg["name"].(string)
			if ok && name != "" {
				if len(name) > 20 {
					name = name[:20]
				}
				name = html.EscapeString(name) // превращает <script> в &lt;script&gt;
				allViewers[connWS].Name = name
			}

			addViewers(msg)
			sendMSG(msg, connWS)

		case "updateViewer":
			if t, ok := msg["time"].(float64); ok {
				allViewers[connWS].Time = t
				allViewers[connWS].UpdatedAt = time.Now()
			}

			if paused, ok := msg["paused"].(bool); ok {
				allViewers[connWS].Paused = paused
			}

			fmt.Println("updateViewer", allViewers[connWS].Name, allViewers[connWS].Paused)

		case "sync_request": // синхронизация по кнопке - пользователь синхронизируется с другим пользователем
			msg := videoSync(connWS)
			connWS.WriteJSON(msg)
			continue

		default:
			fmt.Println(msgType, userIP)
		}

		addViewers(msg)
		sendMSG(msg, connWS)
	}
}

func main() {
	wd, _ := os.Getwd()
	fmt.Println("Рабочая папка:", wd)
	updateRoom("", true, 0)

	mux := http.NewServeMux()

	mux.HandleFunc("/", mainPage)
	mux.HandleFunc("/test/", testPage)
	mux.HandleFunc("/api/log", logAction)
	mux.HandleFunc("/ws", wsConnHandler) // принимает все запросы через websocket

	// ОБЯЗАТЕЛЬНО: отдача статических файлов (CSS, изображения), js
	mux.Handle("/css/", http.StripPrefix("/css/", http.FileServer(http.Dir("css"))))
	mux.Handle("/js/", http.StripPrefix("/js/", http.FileServer(http.Dir("js"))))
	mux.Handle("/static/", http.StripPrefix("/static/", http.FileServer(http.Dir("static"))))

	// Оборачиваем в security headers middleware
	log.Fatal(http.ListenAndServe(":3000", securityHeaders(mux)))
}

// middleware для добавления защитных заголовков
func securityHeaders(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Security-Policy",
			"default-src 'self'; "+
				"script-src 'self' 'unsafe-inline' https://cdn.jsdelivr.net https://www.youtube.com; "+
				"style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; "+
				"font-src https://fonts.gstatic.com; "+
				"media-src * blob:; "+
				"connect-src 'self' ws: wss: https://*; "+
				"img-src 'self' data: https:; "+
				"frame-src https://www.youtube.com")
		w.Header().Set("X-Content-Type-Options", "nosniff")
		w.Header().Set("X-Frame-Options", "DENY")
		next.ServeHTTP(w, r)
	})
}

// для теста
// https://video2.anilib.me/.%D0%B0s//uploads/converted_videos/anime/26629/players/141276/253a2a08-44c3-4245-8f48-045c89f683e1_1080.mp4
// https://video2.anilib.me/.%D0%B0s//uploads/converted_videos/anime/26629/players/140543/e62bbb66-f34a-48e6-ab9a-610e4103f87e_1080.mp4
